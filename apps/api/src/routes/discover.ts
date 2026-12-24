import { Hono } from "hono";
import { z } from "zod";
import { body, HttpError } from "../lib/http";
import type { AuthVars } from "../middleware/auth";

export const discover = new Hono<{ Variables: AuthVars }>();

/** Well-known OpenAI-compatible providers, so a vendor name alone can resolve an endpoint. */
const KNOWN: Record<string, string> = {
  openrouter: "https://openrouter.ai/api/v1",
  together: "https://api.together.xyz/v1",
  fireworks: "https://api.fireworks.ai/inference/v1",
  groq: "https://api.groq.com/openai/v1",
  deepinfra: "https://api.deepinfra.com/v1/openai",
  hyperbolic: "https://api.hyperbolic.xyz/v1",
  cerebras: "https://api.cerebras.ai/v1",
  sambanova: "https://api.sambanova.ai/v1",
  novita: "https://api.novita.ai/v3/openai",
  mistral: "https://api.mistral.ai/v1",
  deepseek: "https://api.deepseek.com/v1",
  openai: "https://api.openai.com/v1",
};
const PRECISIONS = ["BF16", "FP16", "FP8", "INT8", "INT4", "GPTQ", "AWQ", "GGUF"];
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const num = (v: unknown) => { const x = typeof v === "string" ? Number(v) : v; return typeof x === "number" && Number.isFinite(x) ? x : null; };

function resolveBase(vendor: string, baseUrl?: string) {
  if (baseUrl) return baseUrl.replace(/\/+$/, "");
  const v = norm(vendor).replace(/ /g, "");
  const hit = Object.keys(KNOWN).find((k) => v.includes(k));
  return hit ? KNOWN[hit]! : null;
}

function score(id: string, name: string, q: string) {
  const a = norm(id), n = norm(name), t = norm(q);
  if (!t) return 0;
  if (a === t || n === t) return 100;
  const toks = t.split(" ").filter(Boolean);
  const hay = `${a} ${n}`;
  const hit = toks.filter((x) => hay.includes(x)).length;
  return hit === toks.length ? 50 + hit : hit / toks.length * 30;
}

/** Pull whatever claims the provider's model listing exposes; providers differ, so every field is optional. */
function extract(m: any) {
  const ctx = num(m.context_length) ?? num(m.context_window) ?? num(m.max_model_len) ?? num(m.max_context_length) ?? num(m.top_provider?.context_length) ?? num(m.limits?.max_context);
  let pricing: { inputPerMTok: number; outputPerMTok: number } | null = null;
  const p = m.pricing;
  if (p) {
    const pi = num(p.prompt), po = num(p.completion);          // OpenRouter: $ per token
    const ti = num(p.input), to = num(p.output);               // Together: $ per M tokens
    if (pi != null && po != null) pricing = { inputPerMTok: +(pi * 1e6).toFixed(4), outputPerMTok: +(po * 1e6).toFixed(4) };
    else if (ti != null && to != null) pricing = { inputPerMTok: ti, outputPerMTok: to };
  }
  const q = String(m.quantization ?? m.precision ?? m.dtype ?? "").trim();
  const precision = PRECISIONS.find((x) => x.toLowerCase() === q.toLowerCase()) ?? null;
  return { contextWindow: ctx, pricing, quantization: q || null, precision };
}

discover.post("/discover", async (c) => {
  const { vendor, model, baseUrl, apiKey } = await body(c, z.object({ vendor: z.string().default(""), model: z.string().min(1), baseUrl: z.string().url().optional().or(z.literal("")), apiKey: z.string().min(1) }));
  const base = resolveBase(vendor, baseUrl || undefined);
  if (!base) throw new HttpError(422, `Unknown vendor "${vendor}": enter its API base URL (OpenAI-compatible, ending in /v1).`);
  let res: Response;
  try { res = await fetch(`${base}/models`, { headers: { authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(20_000) }); }
  catch (e) { throw new HttpError(422, `Could not reach ${base}/models: ${(e as Error).message}`); }
  if (res.status === 401 || res.status === 403) throw new HttpError(422, "The vendor rejected the API key.");
  if (!res.ok) throw new HttpError(422, `${base}/models answered HTTP ${res.status}.`);
  const json: any = await res.json().catch(() => null);
  const list: any[] = Array.isArray(json?.data) ? json.data : Array.isArray(json) ? json : [];
  if (!list.length) throw new HttpError(422, "The vendor's model list is empty or in an unknown format.");
  const ranked = list.map((m) => ({ m, s: score(String(m.id ?? ""), String(m.name ?? m.display_name ?? ""), model) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
  const toResult = (m: any) => ({ vendorModelId: String(m.id), displayName: m.name ?? m.display_name ?? null, ...extract(m) });
  return c.json({ baseUrl: base, totalModels: list.length, match: ranked[0] ? toResult(ranked[0].m) : null, candidates: ranked.slice(0, 8).map((x) => toResult(x.m)) });
});
