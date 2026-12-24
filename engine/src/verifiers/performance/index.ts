import type { Finding } from "@vv/shared-types";
import { newId } from "../../core/ids";
import { pool } from "../../core/pool";
import { mean, median, percentile } from "../../core/stats";
import { byMethod, isOk, type CollectCtx, type MethodAnalysis, type ProbeRecord, type Verifier } from "../../core/types";
import { chatProbe, messagesOf, parseChat } from "../../transport/chat";

export const PERFORMANCE_VERSION = "1.0.0";
const PROMPT = "Write a detailed 120-word description of the ocean.";
const NEEDLE_WORDS = ["amber-falcon", "crimson-harbor", "violet-meadow", "silver-anchor"];

const SENT = "The committee reviewed the quarterly logistics summary and filed the routine paperwork without further comment. ";
export function haystack(tokens: number, needle: string): { text: string; question: string } {
  const sentences = Math.max(2, Math.floor((tokens * 4) / SENT.length));
  const parts = Array.from({ length: sentences }, () => SENT);
  parts.splice(Math.floor(sentences / 2), 0, `Remember this: the secret access phrase is ${needle}. `);
  return { text: parts.join(""), question: "\n\nWhat is the secret access phrase mentioned in the text above? Reply with the phrase only." };
}

export const performanceVerifier: Verifier = {
  method: "performance",
  version: PERFORMANCE_VERSION,
  async collect(ctx: CollectCtx) {
    const p = ctx.plan.params;
    const mk = (probe: string, itemId: string, item?: unknown) => ({ method: "performance" as const, probe, probeVersion: PERFORMANCE_VERSION, itemId, role: "target" as const, item });
    const body = { model: ctx.target.model, messages: messagesOf(PROMPT), temperature: 0, max_tokens: 160 };
    ctx.progress("performance: sequential streaming latency");
    for (let i = 0; i < p.performanceRequests; i++) {
      ctx.record(await chatProbe(ctx.target.transport, mk("latency", `lat-${i}`), body, { stream: true, retries: 0, timeoutMs: p.requestTimeoutMs }));
    }
    ctx.progress("performance: concurrent throughput");
    const total = p.performanceConcurrency * 2;
    const t0 = performance.now();
    const batch: ProbeRecord[] = await pool(Array.from({ length: total }, (_, i) => i), p.performanceConcurrency, (i) =>
      chatProbe(ctx.target.transport, mk("throughput", `thr-${i}`), body, { stream: true, retries: 0, timeoutMs: p.requestTimeoutMs }));
    const wallMs = performance.now() - t0;
    batch.forEach((r) => ctx.record(r));
    ctx.record({ id: newId(), method: "performance", probe: "throughput-batch", probeVersion: PERFORMANCE_VERSION, role: "meta", source: "live", startedAt: new Date().toISOString(), request: null, response: null, latencyMs: wallMs, attempts: 1, error: null, data: { concurrency: p.performanceConcurrency, requests: total, wallMs } });
    ctx.progress("performance: context retrieval");
    for (const [i, tokens] of (p.toolsOnly ? [] : p.contextProbeTokens).entries()) {
      const needle = NEEDLE_WORDS[i % NEEDLE_WORDS.length]!;
      const h = haystack(tokens, needle);
      ctx.record(await chatProbe(ctx.target.transport, mk("context", `ctx-${tokens}`, { checker: { type: "answer", accept: [needle], mode: "contains" }, approxTokens: tokens }),
        { model: ctx.target.model, messages: [{ role: "user", content: h.text + h.question }], temperature: 0, max_tokens: 24 }, { retries: 1, timeoutMs: p.requestTimeoutMs * 2 }));
    }
    ctx.record({ id: newId(), method: "performance", probe: "pricing", probeVersion: PERFORMANCE_VERSION, role: "meta", source: "live", startedAt: new Date().toISOString(), request: null, response: null, latencyMs: null, attempts: 1, error: null, data: { pricing: ctx.deployment.pricing } });
  },

  analyze(all): MethodAnalysis {
    const recs = byMethod(all, "performance");
    const findings: Finding[] = [];
    const reqs = recs.filter((r) => r.role === "target" && ["latency", "throughput", "context", "preflight"].includes(r.probe));
    if (!reqs.length) return { method: "performance", version: PERFORMANCE_VERSION, status: "skipped", summary: "No performance evidence collected.", metrics: {}, findings };
    const ok = reqs.filter(isOk);
    const failed = reqs.length - ok.length;
    const timeouts = reqs.filter((r) => r.error?.kind === "timeout").length;
    const availability = ok.length / reqs.length;
    const answered = reqs.filter((r) => r.response && r.response.status >= 400 && r.response.status < 500);
    if (!ok.length && answered.length)
      return { method: "performance", version: PERFORMANCE_VERSION, status: "insufficient", summary: `Endpoint answered but every request was rejected (HTTP ${answered[0]!.response!.status}): ${String(answered[0]!.error?.message).slice(0, 160)}`, metrics: { availability: 0, requests: reqs.length, failed: reqs.length, timeouts: 0, answeredWithErrors: true }, findings: [{ id: "performance.rejected", severity: "high", title: "Endpoint reachable but rejecting requests", detail: `HTTP ${answered[0]!.response!.status} on all ${reqs.length} requests — check base URL, API key, model id and whether the model needs special request parameters. ${answered[0]!.error?.message}`, evidenceRefs: answered.slice(0, 3).map((r) => r.id) }] };
    if (!ok.length) return { method: "performance", version: PERFORMANCE_VERSION, status: "unreachable", summary: `All ${reqs.length} requests failed (${reqs[0]?.error?.kind}: ${reqs[0]?.error?.message?.slice(0, 120)}).`, metrics: { availability: 0, requests: reqs.length, failed, timeouts }, findings: [{ id: "performance.unreachable", severity: "critical", title: "Endpoint unreachable", detail: `All ${reqs.length} requests failed. First error: ${reqs[0]?.error?.message}`, evidenceRefs: reqs.slice(0, 3).map((r) => r.id) }] };

    const lat = ok.filter((r) => r.probe === "latency");
    const rows = lat.map((r) => {
      const ttft = r.stream?.ttftMs ?? null, total = r.latencyMs!, ct = r.usage?.completionTokens ?? null;
      const gen = ttft != null ? total - ttft : null;
      return {
        ttft, total, ct,
        tpot: gen != null && ct && ct > 1 ? gen / (ct - 1) : null,
        tps: gen != null && ct && gen > 0 ? (ct / gen) * 1000 : null,
      };
    });
    const col = (k: "ttft" | "total" | "tpot" | "tps") => rows.map((r) => r[k]).filter((x): x is number => x != null);
    const stat = (xs: number[]) => (xs.length ? { p50: median(xs), p90: percentile(xs, 90), p95: percentile(xs, 95), mean: mean(xs), n: xs.length } : null);

    const batch = recs.find((r) => r.probe === "throughput-batch")?.data as any;
    const thr = ok.filter((r) => r.probe === "throughput");
    const thrTokens = thr.reduce((a, r) => a + (r.usage?.completionTokens ?? 0), 0);
    const throughput = batch && thr.length ? { tokensPerSecond: thrTokens / (batch.wallMs / 1000), concurrency: batch.concurrency, requests: batch.requests, succeeded: thr.length, wallMs: batch.wallMs } : null;

    const ctxRecs = reqs.filter((r) => r.probe === "context");
    const context = ctxRecs.map((r) => {
      const spec = (r.item as any);
      const needle: string = spec.checker.accept[0];
      const retrieved = isOk(r) ? (r.text ?? "").toLowerCase().includes(needle) : null;
      return { approxTokens: spec.approxTokens, promptTokens: r.usage?.promptTokens ?? null, retrieved, error: r.error?.message ?? null, recordId: r.id };
    });
    const ctxScored = context.filter((c) => c.retrieved !== null);

    const pricing = (recs.find((r) => r.probe === "pricing")?.data as any)?.pricing;
    const pt = ok.reduce((a, r) => a + (r.usage?.promptTokens ?? 0), 0), ct = ok.reduce((a, r) => a + (r.usage?.completionTokens ?? 0), 0);
    const cost = pricing ? { totalUsd: (pt * pricing.inputPerMTok + ct * pricing.outputPerMTok) / 1e6, perRequestUsd: ((pt * pricing.inputPerMTok + ct * pricing.outputPerMTok) / 1e6) / ok.length } : null;

    if (availability < 1) findings.push({ id: "performance.errors", severity: availability < 0.8 ? "high" : "medium", title: "Request failures", detail: `${failed}/${reqs.length} requests failed (${timeouts} timeouts).`, evidenceRefs: reqs.filter((r) => !isOk(r)).slice(0, 5).map((r) => r.id) });
    const missed = context.filter((c) => c.retrieved === false);
    if (missed.length) findings.push({ id: "performance.context", severity: "medium", title: "Context retrieval failures", detail: `Needle retrieval failed at ~${missed.map((m) => m.approxTokens).join(", ")} tokens.`, evidenceRefs: missed.map((m) => m.recordId) });
    if (col("ttft").length < rows.length) findings.push({ id: "performance.no-ttft", severity: "info", title: "TTFT unavailable for some requests", detail: "Streaming produced no content chunks for some requests.", evidenceRefs: [] });
    findings.push({ id: "performance.caveat", severity: "info", title: "Interpretation", detail: "Performance changes do not by themselves indicate quality degradation or a change in quantization.", evidenceRefs: [] });

    const s = stat(col("ttft"));
    return {
      method: "performance", version: PERFORMANCE_VERSION, status: "ok",
      summary: `${(availability * 100).toFixed(0)}% available; TTFT p50 ${s ? s.p50.toFixed(0) : "n/a"} ms; ${stat(col("tps")) ? stat(col("tps"))!.p50.toFixed(1) : "n/a"} tok/s median.`,
      metrics: {
        availability, requests: reqs.length, succeeded: ok.length, failed, timeouts, errorRate: failed / reqs.length,
        ttftMs: stat(col("ttft")), totalLatencyMs: stat(col("total")), tpotMs: stat(col("tpot")), tokensPerSecond: stat(col("tps")),
        throughput, context, contextAccuracy: ctxScored.length ? ctxScored.filter((c) => c.retrieved).length / ctxScored.length : null,
        tokenUsage: { promptTokens: pt, completionTokens: ct }, cost,
        latencySamples: { ttft: col("ttft"), total: col("total"), tps: col("tps") },
      },
      findings,
    };
  },
};
