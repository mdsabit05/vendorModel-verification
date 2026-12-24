import type { ProbeRecord } from "@vv/validators";
import { newId } from "../core/ids";
import type { ApiTransport, RawResult } from "./client";

export interface ChatParsed {
  text: string;
  reasoning: string;
  toolCalls: { name: string; arguments: string }[];
  model: string | null;
  finishReason: string | null;
  systemFingerprint: string | null;
  usage: { promptTokens: number | null; completionTokens: number | null; totalTokens: number | null } | null;
  /** first generated token's top logprobs, if provided */
  firstTokenTop: { token: string; logprob: number }[] | null;
  tokenLogprobCount: number | null;
}

/** Tool-call-only models answer through the placeholder `respond` tool; its `message` argument is their text answer. */
export const RESPOND_TOOL = "respond";
function respondMessage(toolCalls: { name: string; arguments: string }[]): string {
  const c = toolCalls.find((t) => t.name === RESPOND_TOOL);
  if (!c) return "";
  try { const m = JSON.parse(c.arguments)?.message; return typeof m === "string" ? m : ""; } catch { return ""; }
}

export function parseChat(body: any): ChatParsed {
  const ch = body?.choices?.[0];
  const msg = ch?.message ?? {};
  const u = body?.usage;
  const lp = ch?.logprobs?.content;
  const toolCalls = (msg.tool_calls ?? []).map((t: any) => ({ name: t.function?.name ?? "", arguments: t.function?.arguments ?? "" }));
  const content = typeof msg.content === "string" ? msg.content : Array.isArray(msg.content) ? msg.content.map((p: any) => p.text ?? "").join("") : "";
  return {
    text: content.trim() ? content : respondMessage(toolCalls),
    reasoning: msg.reasoning_content ?? msg.reasoning ?? "",
    toolCalls,
    model: body?.model ?? null,
    finishReason: ch?.finish_reason ?? null,
    systemFingerprint: body?.system_fingerprint ?? null,
    usage: u ? { promptTokens: u.prompt_tokens ?? null, completionTokens: u.completion_tokens ?? null, totalTokens: u.total_tokens ?? null } : null,
    firstTokenTop: lp?.[0]?.top_logprobs?.map((t: any) => ({ token: t.token, logprob: t.logprob })) ?? null,
    tokenLogprobCount: Array.isArray(lp) ? lp.length : null,
  };
}

export interface ProbeMeta {
  method: ProbeRecord["method"];
  probe: string;
  probeVersion: string;
  itemId?: string;
  category?: string;
  role: ProbeRecord["role"];
  item?: unknown;
  data?: unknown;
}

export function toRecord(meta: ProbeMeta, req: { method: string; path: string; body?: unknown } | null, raw: RawResult | null, startedAt: string): ProbeRecord {
  const parsed = raw && !raw.error && raw.body && typeof raw.body === "object" && (raw.body as any).choices ? parseChat(raw.body) : null;
  return {
    id: newId(),
    ...meta,
    source: "live",
    startedAt,
    request: req,
    response: raw ? { status: raw.status, headers: raw.headers, body: raw.body } : null,
    stream: raw?.stream,
    text: parsed?.text,
    usage: parsed?.usage ?? undefined,
    latencyMs: raw ? Math.round(raw.latencyMs * 100) / 100 : null,
    attempts: raw?.attempts ?? 1,
    error: raw?.error ?? null,
  } as ProbeRecord;
}

/** Execute a chat completion and return a ready-to-store ProbeRecord. */
export async function chatProbe(
  transport: ApiTransport,
  meta: ProbeMeta,
  body: Record<string, unknown>,
  opts: { stream?: boolean; retries?: number; timeoutMs?: number } = {},
): Promise<ProbeRecord> {
  const startedAt = new Date().toISOString();
  // extraBody (provider pin) is merged here too so the recorded request is exactly what was sent
  const reqBody = { ...(transport.cfg.extraBody ?? {}), ...body, ...(opts.stream ? { stream: true, stream_options: { include_usage: true } } : {}) };
  const raw = await transport.request({ path: "/chat/completions", body: reqBody, stream: opts.stream, retries: opts.retries, timeoutMs: opts.timeoutMs });
  return toRecord(meta, { method: "POST", path: "/chat/completions", body: reqBody }, raw, startedAt);
}

export function messagesOf(prompt: string, system?: string) {
  return [...(system ? [{ role: "system", content: system }] : []), { role: "user", content: prompt }];
}
