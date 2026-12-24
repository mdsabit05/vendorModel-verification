/**
 * Shared API transport: one place for auth, timeouts, retries, 429 handling and SSE streaming.
 * Every probe goes through here so raw request/response evidence is captured uniformly.
 */
export interface TransportConfig {
  baseUrl: string;
  apiKey?: string;
  timeoutMs?: number;
  maxRetries?: number;
  extraHeaders?: Record<string, string>;
  /** minimum ms between request starts (simple client-side rate limit) */
  minIntervalMs?: number;
  /** Added to every chat request that has no tools of its own (tool-calling-only models). */
  defaultTools?: unknown[];
  /** Extra top-level fields merged into every chat request body (e.g. OpenRouter `provider` routing). */
  extraBody?: Record<string, unknown>;
}

export interface RawResult {
  status: number;
  headers: Record<string, string>;
  body: unknown;
  latencyMs: number;
  attempts: number;
  stream?: { ttftMs: number | null; chunkCount: number; chunkOffsetsMs: number[] };
  error: { kind: "timeout" | "network" | "http" | "parse"; message: string; status?: number } | null;
}

const KEEP_HEADERS = /^(server|via|date|x-.*|openai-.*|cf-ray|retry-after|content-type|anthropic-.*|fireworks-.*|together-.*|ratelimit.*)$/i;

export class ApiTransport {
  private lastStart = 0;
  constructor(public cfg: TransportConfig) {}

  private url(path: string) {
    return this.cfg.baseUrl.replace(/\/+$/, "") + (path.startsWith("/") ? path : "/" + path);
  }

  async request(opts: {
    method?: string;
    path: string;
    body?: unknown;
    stream?: boolean;
    retries?: number;
    timeoutMs?: number;
    absoluteUrl?: string;
    signal?: AbortSignal;
  }): Promise<RawResult> {
    const maxRetries = opts.retries ?? this.cfg.maxRetries ?? 2;
    let attempt = 0;
    let last: RawResult | null = null;
    while (attempt <= maxRetries) {
      attempt++;
      last = await this.once(opts, attempt);
      const retryable =
        last.error &&
        (last.error.kind === "network" || (last.error.kind === "http" && (last.status === 429 || last.status >= 500)));
      if (!retryable || attempt > maxRetries) break;
      const ra = Number(last.headers["retry-after"]);
      const backoff = Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 30000) : Math.min(500 * 2 ** (attempt - 1), 8000) * (0.75 + Math.random() * 0.5);
      await new Promise((r) => setTimeout(r, backoff));
    }
    last!.attempts = attempt;
    return last!;
  }

  private async once(opts: Parameters<ApiTransport["request"]>[0], attempt: number): Promise<RawResult> {
    if (this.cfg.minIntervalMs) {
      const wait = this.lastStart + this.cfg.minIntervalMs - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    }
    this.lastStart = Date.now();
    const ctl = new AbortController();
    const timeoutMs = opts.timeoutMs ?? this.cfg.timeoutMs ?? 120000;
    const timer = setTimeout(() => ctl.abort(new Error("timeout")), timeoutMs);
    opts.signal?.addEventListener("abort", () => ctl.abort(opts.signal!.reason));
    const t0 = performance.now();
    let reqBody: any = opts.body;
    if (this.cfg.defaultTools && reqBody?.messages && !reqBody.tools) reqBody = { ...reqBody, tools: this.cfg.defaultTools };
    if (this.cfg.extraBody && reqBody?.messages) reqBody = { ...this.cfg.extraBody, ...reqBody };
    const headers: Record<string, string> = { "content-type": "application/json", ...this.cfg.extraHeaders };
    if (this.cfg.apiKey) headers.authorization = `Bearer ${this.cfg.apiKey}`;
    try {
      const res = await fetch(opts.absoluteUrl ?? this.url(opts.path), {
        method: opts.method ?? (opts.body ? "POST" : "GET"),
        headers,
        body: reqBody ? JSON.stringify(reqBody) : undefined,
        signal: ctl.signal,
      });
      const rh: Record<string, string> = {};
      res.headers.forEach((v, k) => { if (KEEP_HEADERS.test(k)) rh[k.toLowerCase()] = v; });
      if (opts.stream && res.ok && res.body) {
        const parsed = await readSse(res.body, t0);
        return { status: res.status, headers: rh, body: parsed.body, latencyMs: performance.now() - t0, attempts: attempt, stream: parsed.stream, error: null };
      }
      const text = await res.text();
      let body: unknown = text;
      try { body = text ? JSON.parse(text) : null; } catch { /* keep text */ }
      const latencyMs = performance.now() - t0;
      if (!res.ok) {
        const msg = typeof body === "object" && body ? JSON.stringify(body).slice(0, 500) : String(text).slice(0, 500);
        return { status: res.status, headers: rh, body, latencyMs, attempts: attempt, error: { kind: "http", message: msg, status: res.status } };
      }
      return { status: res.status, headers: rh, body, latencyMs, attempts: attempt, error: null };
    } catch (e: any) {
      const timedOut = ctl.signal.aborted && String(ctl.signal.reason?.message ?? "").includes("timeout");
      return {
        status: 0, headers: {}, body: null, latencyMs: performance.now() - t0, attempts: attempt,
        error: { kind: timedOut ? "timeout" : "network", message: timedOut ? `timeout after ${timeoutMs}ms` : String(e?.cause?.message ?? e?.message ?? e) },
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Parse an OpenAI-style SSE stream into a non-streaming-shaped body + timing evidence. */
async function readSse(stream: ReadableStream<Uint8Array>, t0: number) {
  const reader = stream.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let content = "", reasoning = "", model: string | undefined, id: string | undefined, finish: string | null = null;
  let usage: any = null, systemFp: string | undefined;
  const toolCalls: Record<number, { id?: string; type: string; function: { name: string; arguments: string } }> = {};
  const logprobContent: any[] = [];
  let ttft: number | null = null, chunks = 0;
  const offsets: number[] = [];
  const handle = (data: string) => {
    if (data === "[DONE]") return;
    let j: any;
    try { j = JSON.parse(data); } catch { return; }
    model ??= j.model; id ??= j.id; systemFp ??= j.system_fingerprint;
    if (j.usage) usage = j.usage;
    const ch = j.choices?.[0];
    if (!ch) return;
    const d = ch.delta ?? {};
    const piece = (d.content ?? "") as string;
    const rpiece = (d.reasoning_content ?? d.reasoning ?? "") as string;
    if (piece || rpiece || d.tool_calls?.length) {
      const now = performance.now() - t0;
      ttft ??= now;
      chunks++;
      if (offsets.length < 2000) offsets.push(Math.round(now * 100) / 100);
    }
    content += piece; reasoning += rpiece;
    for (const tc of d.tool_calls ?? []) {
      const t = (toolCalls[tc.index ?? 0] ??= { type: "function", function: { name: "", arguments: "" } });
      if (tc.id) t.id = tc.id;
      if (tc.function?.name) t.function.name += tc.function.name;
      if (tc.function?.arguments) t.function.arguments += tc.function.arguments;
    }
    if (ch.logprobs?.content) logprobContent.push(...ch.logprobs.content);
    if (ch.finish_reason) finish = ch.finish_reason;
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (line.startsWith("data:")) handle(line.slice(5).trim());
    }
  }
  const tcs = Object.values(toolCalls);
  const body = {
    id, model, system_fingerprint: systemFp,
    choices: [{
      index: 0,
      message: { role: "assistant", content, ...(reasoning ? { reasoning_content: reasoning } : {}), ...(tcs.length ? { tool_calls: tcs } : {}) },
      finish_reason: finish,
      ...(logprobContent.length ? { logprobs: { content: logprobContent } } : {}),
    }],
    usage,
    _reconstructedFromStream: true,
  };
  return { body, stream: { ttftMs: ttft, chunkCount: chunks, chunkOffsetsMs: offsets } };
}
