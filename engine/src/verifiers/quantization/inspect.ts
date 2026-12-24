import { createHash } from "node:crypto";

/** Small, dependency-free artifact inspection helpers (HF-style repos + safetensors headers over HTTP Range). */

export interface SafetensorsSummary {
  file: string;
  tensorCount: number;
  dtypeBytes: Record<string, number>; // approx parameter bytes by dtype
  dtypeTensors: Record<string, number>;
  hasQuantTensors: string[]; // e.g. qweight, scales, qzeros, weight_scale
}

const TIMEOUT = 20000;
async function get(url: string, init: RequestInit = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT);
  try { return await fetch(url, { ...init, signal: ctl.signal }); } finally { clearTimeout(t); }
}

export function parseRepo(url: string): { repo: string; revision: string | null } | null {
  try {
    const u = new URL(url);
    if (!/huggingface\.co$/.test(u.hostname)) return null;
    const parts = u.pathname.split("/").filter(Boolean);
    if (parts.length < 2) return null;
    const rev = parts[2] === "tree" || parts[2] === "blob" || parts[2] === "resolve" ? parts[3] ?? null : null;
    return { repo: `${parts[0]}/${parts[1]}`, revision: rev };
  } catch { return null; }
}

export async function fetchRepoConfig(repo: string, revision: string | null) {
  const rev = revision ?? "main";
  const r = await get(`https://huggingface.co/${repo}/raw/${rev}/config.json`);
  if (!r.ok) throw new Error(`config.json HTTP ${r.status}`);
  const j = (await r.json()) as any;
  return { torch_dtype: j.torch_dtype ?? j.dtype ?? null, quantization_config: j.quantization_config ?? null, architectures: j.architectures ?? null, max_position_embeddings: j.max_position_embeddings ?? null, model_type: j.model_type ?? null };
}

export async function fetchRepoTree(repo: string, revision: string | null): Promise<{ path: string; size: number; sha256: string | null }[]> {
  const r = await get(`https://huggingface.co/api/models/${repo}/tree/${revision ?? "main"}`);
  if (!r.ok) throw new Error(`tree HTTP ${r.status}`);
  const j = (await r.json()) as any[];
  return j.filter((f) => f.type === "file").map((f) => ({ path: f.path, size: f.size, sha256: f.lfs?.oid ?? null }));
}

export async function readSafetensorsHeader(fileUrl: string, file: string): Promise<SafetensorsSummary> {
  const head = await get(fileUrl, { headers: { Range: "bytes=0-7" } });
  if (!head.ok && head.status !== 206) throw new Error(`range read HTTP ${head.status}`);
  const lenBuf = Buffer.from(await head.arrayBuffer());
  const n = Number(lenBuf.readBigUInt64LE(0));
  if (n <= 0 || n > 100 * 1024 * 1024) throw new Error(`implausible header length ${n}`);
  const h = await get(fileUrl, { headers: { Range: `bytes=8-${7 + n}` } });
  const header: Record<string, any> = JSON.parse(Buffer.from(await h.arrayBuffer()).toString("utf8"));
  const dtypeBytes: Record<string, number> = {}, dtypeTensors: Record<string, number> = {};
  const quant = new Set<string>();
  let count = 0;
  for (const [name, t] of Object.entries(header)) {
    if (name === "__metadata__") continue;
    count++;
    const bytes = (t.data_offsets?.[1] ?? 0) - (t.data_offsets?.[0] ?? 0);
    dtypeBytes[t.dtype] = (dtypeBytes[t.dtype] ?? 0) + bytes;
    dtypeTensors[t.dtype] = (dtypeTensors[t.dtype] ?? 0) + 1;
    for (const q of ["qweight", "qzeros", "scales", "weight_scale", "g_idx", "input_scale", "weight_scale_inv"]) if (name.endsWith(q)) quant.add(q);
  }
  return { file, tensorCount: count, dtypeBytes, dtypeTensors, hasQuantTensors: [...quant] };
}

/** Streaming sha256 of a remote file (opt-in: can be many GB). */
export async function hashRemote(url: string): Promise<string> {
  const r = await fetch(url);
  if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
  const h = createHash("sha256");
  const reader = r.body.getReader();
  for (;;) { const { done, value } = await reader.read(); if (done) break; h.update(value); }
  return h.digest("hex");
}

/* ---------- canonicalization of precision strings ---------- */
export function canonTags(s: string | null | undefined): Set<string> {
  const out = new Set<string>();
  if (!s) return out;
  const x = s.toLowerCase();
  if (/bf16|bfloat16/.test(x)) out.add("BF16");
  if (/\bfp16\b|float16|\bf16\b|half/.test(x)) out.add("FP16");
  if (/fp8|float8|f8_e|e4m3|e5m2|w8a8-fp8/.test(x)) out.add("FP8");
  if (/int8|\bi8\b|w8a8|8-?bit/.test(x)) out.add("INT8");
  if (/int4|w4a16|w4a8|4-?bit|nf4|\bq4/.test(x)) out.add("INT4");
  if (/gptq/.test(x)) out.add("GPTQ");
  if (/awq/.test(x)) out.add("AWQ");
  if (/gguf|\bq[2-8]_[0-9ak]/.test(x)) out.add("GGUF");
  return out;
}
export const tagsAgree = (a: Set<string>, b: Set<string>) => [...a].some((t) => b.has(t));

export function precisionFromInspection(cfg: { torch_dtype: string | null; quantization_config: any } | null, sts: SafetensorsSummary[]): { tags: Set<string>; basis: string[] } {
  const tags = new Set<string>(); const basis: string[] = [];
  const qc = cfg?.quantization_config;
  if (qc) {
    const method = String(qc.quant_method ?? qc.quantization_method ?? "").toLowerCase();
    canonTags(method).forEach((t) => tags.add(t));
    if (qc.bits) { canonTags(`int${qc.bits}`).forEach((t) => tags.add(t)); basis.push(`quantization_config: method=${method || "?"} bits=${qc.bits}${qc.group_size ? ` group_size=${qc.group_size}` : ""}`); }
    else basis.push(`quantization_config: ${JSON.stringify(qc).slice(0, 160)}`);
    if (method.includes("fp8") || String(qc.weight_dtype ?? qc.fmt ?? "").includes("e4m3")) tags.add("FP8");
  }
  if (sts.length) {
    const agg: Record<string, number> = {};
    sts.forEach((s) => Object.entries(s.dtypeBytes).forEach(([d, b]) => (agg[d] = (agg[d] ?? 0) + b)));
    const total = Object.values(agg).reduce((a, b) => a + b, 0) || 1;
    const dom = Object.entries(agg).sort((a, b) => b[1] - a[1])[0];
    basis.push(`safetensors tensors by bytes: ${Object.entries(agg).map(([d, b]) => `${d} ${(100 * b / total).toFixed(0)}%`).join(", ")}`);
    if (!qc && dom) {
      if (dom[0] === "BF16") tags.add("BF16"); else if (dom[0] === "F16") tags.add("FP16");
      else if (dom[0].startsWith("F8")) tags.add("FP8"); else if (dom[0] === "I8" || dom[0] === "U8") tags.add("INT8");
    }
    if (sts.some((s) => s.hasQuantTensors.includes("qweight")) && !qc) basis.push("qweight tensors present but no quantization_config found");
  }
  return { tags, basis };
}
