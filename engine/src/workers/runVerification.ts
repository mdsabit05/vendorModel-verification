import type { Method, RunVerdict } from "@vv/shared-types";
import type { EvidenceArtifact, ProbeRecord } from "@vv/validators";
import { compareArtifacts, type Comparison } from "../comparison/compare";
import { digestOf } from "../core/canonical";
import { newId } from "../core/ids";
import type { CollectCtx, Embedder, Endpoint, HistoryInput, JudgeClient, MethodAnalysis, Suite } from "../core/types";
import { buildArtifact, buildPlan, serializeArtifact, writeArtifact } from "../evidence/artifact";
import { aiSummarize, renderReportMarkdown } from "../reporting/report";
import { computeVerdict, deriveAlerts, type AlertDraft } from "../reporting/verdict";
import { ApiTransport } from "../transport/client";
import { chatProbe, messagesOf } from "../transport/chat";
import { EXECUTION_ORDER, PROBE_VERSIONS, VERIFIERS, analyzeAll } from "../verifiers";
import { collectSimilaritySide } from "../verifiers/similarity";
import { collectQuantizationSide } from "../verifiers/quantization";

export const TUNING = { preflightAttempts: 3, preflightDelayMs: 3000 };

export interface TargetConfig {
  baseUrl: string; apiKey: string; model: string;
  claimedRevision: string | null; claimedPrecision: string | null; claimedQuantMethod: string | null; declaredContextWindow: number | null;
  weightsUrl: string | null; runtimeConfigUrl: string | null; declaredArtifactHashes: Record<string, string> | null;
  pricing: { inputPerMTok: number; outputPerMTok: number } | null;
  providerPin?: string | null;
}
export type ReferenceConfig =
  | { kind: "endpoint"; baseUrl: string; apiKey: string; model: string; repo: string | null; revision: string | null; providerPin?: string | null }
  | { kind: "snapshot"; records: ProbeRecord[]; digest: string; repo: string | null; revision: string | null; model: string | null }
  | null;

export interface RunVerificationInput {
  suite: Suite;
  methods?: Method[];
  params?: Parameters<typeof buildPlan>[0]["params"];
  target: TargetConfig;
  reference: ReferenceConfig;
  history: HistoryInput;
  judge?: JudgeClient | null;
  embedder?: Embedder | null;
  storageDir: string;
  /** Alternative to the local filesystem (e.g. object storage): receives the serialised evidence artifact. */
  store?: (path: string, text: string) => Promise<void>;
  baselineArtifact?: EvidenceArtifact | null;
  vendorName?: string; modelName?: string; deploymentLabel?: string;
  onProgress?: (msg: string) => void;
  signal?: AbortSignal;
}
export interface RunVerificationOutput {
  artifact: EvidenceArtifact;
  stored: { path: string; sha256: string; bytes: number };
  analyses: Partial<Record<Method, MethodAnalysis>>;
  verdict: RunVerdict;
  comparison: Comparison | null;
  alerts: AlertDraft[];
  reportMarkdown: string;
  tracked: { metrics: Record<string, number>; fingerprints: Record<string, string> };
  snapshot: { digest: string; data: Record<string, unknown> } | null;
}

const PLACEHOLDER_TOOL = { type: "function", function: { name: "respond", description: "Reply to the user. Put your complete answer to their request in the message field.", parameters: { type: "object", properties: { message: { type: "string", description: "Your complete answer" } }, required: ["message"] } } };
/** OpenRouter routing: restrict the request to one provider and forbid silent fallback to another. */
export const providerRouting = (pin?: string | null) => (pin ? { provider: { only: [pin], allow_fallbacks: false } } : undefined);
export const makeEndpoint = (baseUrl: string, apiKey: string, model: string, label: string, timeoutMs = 120000, toolsOnly = false, providerPin?: string | null): Endpoint => ({
  transport: new ApiTransport({ baseUrl, apiKey, timeoutMs, maxRetries: 2, defaultTools: toolsOnly ? [PLACEHOLDER_TOOL] : undefined, extraBody: providerRouting(providerPin) }), model, label,
});

/** Executes the verification plan and returns immutable evidence + pure analyses. No database access. */
export async function runVerification(inp: RunVerificationInput): Promise<RunVerificationOutput> {
  const methods = EXECUTION_ORDER.filter((m) => (inp.methods ?? EXECUTION_ORDER).includes(m));
  const ref = inp.reference;
  const { plan, planDigest, configDigest } = buildPlan({
    suite: inp.suite, methods, params: inp.params, probeVersions: PROBE_VERSIONS,
    target: { baseUrl: inp.target.baseUrl, declaredModel: inp.target.model, claimedRevision: inp.target.claimedRevision, claimedPrecision: inp.target.claimedPrecision, claimedQuantMethod: inp.target.claimedQuantMethod, declaredContextWindow: inp.target.declaredContextWindow, providerPin: inp.target.providerPin ?? null },
    reference: ref ? { kind: ref.kind, model: ref.kind === "endpoint" ? ref.model : ref.model, repo: ref.repo, revision: ref.revision, snapshotDigest: ref.kind === "snapshot" ? ref.digest : null, providerPin: ref.kind === "endpoint" ? ref.providerPin ?? null : null } : { kind: "none", model: null, repo: null, revision: null, snapshotDigest: null },
  });
  const progress = (m: string) => inp.onProgress?.(m);
  const records: ProbeRecord[] = [];
  const target = makeEndpoint(inp.target.baseUrl, inp.target.apiKey, inp.target.model, "target", plan.params.requestTimeoutMs, plan.params.toolsOnly, inp.target.providerPin);
  const ctx: CollectCtx = {
    plan, suite: inp.suite, target,
    reference: ref?.kind === "endpoint" ? makeEndpoint(ref.baseUrl, ref.apiKey, ref.model, "reference", plan.params.requestTimeoutMs, false, ref.providerPin) : null,
    referenceSnapshot: ref?.kind === "snapshot" ? ref.records : null,
    judge: inp.judge ?? null, embedder: inp.embedder ?? null, history: inp.history,
    deployment: { weightsUrl: inp.target.weightsUrl, runtimeConfigUrl: inp.target.runtimeConfigUrl, declaredArtifactHashes: inp.target.declaredArtifactHashes, pricing: inp.target.pricing, referenceRepo: ref?.repo ?? null, referenceRevision: ref?.revision ?? null },
    records, record: (r) => records.push(r), progress, signal: inp.signal,
  };

  // Preflight (counts as availability evidence): don't burn the whole plan against a dead endpoint.
  let reachable = false;
  for (let i = 0; i < TUNING.preflightAttempts && !reachable; i++) {
    if (i) await new Promise((r) => setTimeout(r, TUNING.preflightDelayMs));
    const rec = await chatProbe(target.transport, { method: "performance", probe: "preflight", probeVersion: PROBE_VERSIONS.performance, itemId: `pre-${i}`, role: "target" }, { model: target.model, messages: messagesOf("Reply with: ok"), max_tokens: 8, temperature: 0 }, { retries: 0, timeoutMs: Math.min(plan.params.requestTimeoutMs, 30000) });
    records.push(rec);
    reachable = !!rec.response && rec.response.status > 0 && rec.response.status < 500; // any HTTP answer means the endpoint is up; errors are reported, not hidden
    progress(`preflight ${i + 1}/${TUNING.preflightAttempts}: ${rec.error ? rec.error.message.slice(0, 120) : "ok"}`);
  }
  for (const m of methods) {
    if (inp.signal?.aborted) throw new Error("cancelled");
    if (!reachable && m !== "drift") continue;
    progress(`running ${m}`);
    try { await VERIFIERS[m].collect(ctx); }
    catch (e: any) {
      records.push({ id: newId(), method: m, probe: "collector-error", probeVersion: PROBE_VERSIONS[m], role: "meta", source: "live", startedAt: new Date().toISOString(), request: null, response: null, latencyMs: null, attempts: 1, error: { kind: "collector", message: String(e?.stack ?? e).slice(0, 1000) } });
    }
  }

  const artifact = buildArtifact(plan, planDigest, configDigest, records);
  let stored: { path: string; sha256: string; bytes: number };
  if (inp.store) { const s = serializeArtifact(artifact); await inp.store(s.path, s.text); stored = { path: s.path, sha256: s.sha256, bytes: s.bytes }; }
  else stored = writeArtifact(inp.storageDir, artifact);
  const analyses = await analyzeAll(records, plan);
  const verdict = computeVerdict(analyses);
  const comparison = inp.baselineArtifact ? await compareArtifacts(inp.baselineArtifact, artifact, { cur: analyses }) : null;
  const alerts = deriveAlerts(analyses);
  const drift = analyses.drift;
  let tracked = { metrics: (drift?.metrics.tracked ?? {}) as Record<string, number>, fingerprints: (drift?.fingerprints ?? {}) as Record<string, string> };
  if (!drift) {
    const { extractTrackedMetrics } = await import("../verifiers/drift");
    const t = await extractTrackedMetrics(records, plan);
    tracked = { metrics: t.metrics, fingerprints: t.fingerprints };
  }
  const snap = analyses.integrity?.metrics.snapshot ? { digest: analyses.integrity.metrics.snapshotDigest as string, data: analyses.integrity.metrics.snapshot as Record<string, unknown> } : null;
  const aiSummary = inp.judge && verdict.overall !== "CONSISTENT" ? await aiSummarize(inp.judge, verdict, analyses) : null;
  const reportMarkdown = renderReportMarkdown({ vendorName: inp.vendorName ?? "vendor", modelName: inp.modelName ?? "model", deploymentLabel: inp.deploymentLabel ?? "deployment", artifact, analyses, verdict, comparison, aiSummary });
  return { artifact, stored, analyses, verdict, comparison, alerts, reportMarkdown, tracked, snapshot: snap };
}

/** Capture an approved reference snapshot by running the reference-side probes against a trusted endpoint. */
export async function captureReferenceSnapshot(opts: { baseUrl: string; apiKey: string; model: string; providerPin?: string | null; plan?: Parameters<typeof buildPlan>[0]["params"]; suite: Suite; onProgress?: (m: string) => void }) {
  const { plan } = buildPlan({ suite: opts.suite, methods: ["similarity", "quantization"], params: opts.plan, probeVersions: PROBE_VERSIONS, target: { baseUrl: opts.baseUrl, declaredModel: opts.model, claimedRevision: null, claimedPrecision: null, claimedQuantMethod: null, declaredContextWindow: null }, reference: null });
  const ep = makeEndpoint(opts.baseUrl, opts.apiKey, opts.model, "reference", plan.params.requestTimeoutMs, false, opts.providerPin);
  const recs: ProbeRecord[] = [];
  const mk = (method: "similarity" | "quantization") => ({ transport: ep.transport, model: ep.model, role: "reference" as const, method, plan, record: (r: ProbeRecord) => recs.push(r) });
  opts.onProgress?.("capturing similarity probes");
  await collectSimilaritySide(mk("similarity"));
  await collectQuantizationSide(mk("quantization"));
  const failed = recs.filter((r) => r.error).length;
  return { records: recs, digest: digestOf(recs.map((r) => ({ p: r.probe, i: r.itemId, t: r.text, u: r.usage, m: r.method }))), failed };
}
