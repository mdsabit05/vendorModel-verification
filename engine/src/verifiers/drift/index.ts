import type { DriftState, Finding } from "@vv/shared-types";
import { newId } from "../../core/ids";
import { cusumLower, ewma, mean, median, movingAverage, stdev, twoProportionTest } from "../../core/stats";
import type { CollectCtx, HistoryInput, HistoryPoint, MethodAnalysis, ProbeRecord, Verifier } from "../../core/types";
import { benchmarkVerifier, runBenchmarkRound, scoreBenchmark, summarizeScores } from "../benchmark";
import { integrityVerifier } from "../integrity";
import { performanceVerifier } from "../performance";
import { quantizationVerifier } from "../quantization";
import { similarityVerifier } from "../similarity";

export const DRIFT_VERSION = "1.0.0";
/** one-sided significance level for declaring degradation */
export const ALPHA = 0.05;
/** minimum absolute accuracy drop to care about, regardless of significance */
export const MIN_DROP = 0.05;

/** Extract the metrics tracked over time from a set of analyses (stored in quality_scores / fingerprints). */
export async function extractTrackedMetrics(records: ProbeRecord[], plan: any) {
  const [b, s, p, i, q] = await Promise.all([
    benchmarkVerifier.analyze(records, plan), similarityVerifier.analyze(records, plan), performanceVerifier.analyze(records, plan),
    integrityVerifier.analyze(records, plan), quantizationVerifier.analyze(records, plan),
  ]);
  const m: Record<string, number> = {};
  const put = (k: string, v: unknown) => { if (typeof v === "number" && Number.isFinite(v)) m[k] = v; };
  put("benchmark.accuracy", b.metrics.accuracy?.value); put("benchmark.n", b.metrics.n); put("benchmark.correct", b.metrics.correct);
  for (const [c, w] of Object.entries<any>(b.metrics.categories ?? {})) put(`benchmark.category.${c}`, w.value);
  put("similarity.exactMatch", s.metrics.exact?.exactMatch); put("similarity.semantic", s.metrics.semantic?.mean);
  put("similarity.meanJs", s.metrics.oneToken?.meanJs); put("similarity.top1Agreement", s.metrics.oneToken?.top1Agreement);
  put("similarity.reasoningShare", s.metrics.reasoning?.target?.reasoningShare);
  put("performance.ttftP50", p.metrics.ttftMs?.p50); put("performance.tpsP50", p.metrics.tokensPerSecond?.p50);
  put("performance.totalP95", p.metrics.totalLatencyMs?.p95); put("performance.availability", p.metrics.availability);
  put("performance.contextAccuracy", p.metrics.contextAccuracy);
  put("integrity.consistency", i.metrics.consistency);
  const fingerprints = { ...(s.fingerprints ?? {}), ...(i.fingerprints ?? {}), ...(q.fingerprints ?? {}) };
  const analyses = { benchmark: b, similarity: s, performance: p, integrity: i, quantization: q };
  return { metrics: m, fingerprints, analyses };
}

export const driftVerifier: Verifier = {
  method: "drift",
  version: DRIFT_VERSION,
  /**
   * Records the history context (so the analysis is self-contained) and, when a possible quality drop is seen,
   * re-runs the benchmark `confirmationRounds` times before the verdict is declared "confirmed".
   */
  async collect(ctx: CollectCtx) {
    ctx.record({
      id: newId(), method: "drift", probe: "history", probeVersion: DRIFT_VERSION, role: "meta", source: "live", startedAt: new Date().toISOString(),
      request: null, response: null, latencyMs: null, attempts: 1, error: null, data: ctx.history,
    });
    const base = ctx.history.baseline;
    const benchRecs = ctx.records.filter((r) => r.method === "benchmark");
    if (!base || !benchRecs.length || ctx.plan.params.confirmationRounds < 1) return;
    const cur = summarizeScores(await scoreBenchmark(benchRecs, 0));
    const bn = base.metrics["benchmark.n"], bc = base.metrics["benchmark.correct"];
    if (!bn || bc === undefined || !cur.n) return;
    const t = twoProportionTest(bc, bn, cur.correct, cur.n);
    if (!(t.pLess < ALPHA * 2 || -t.diff >= MIN_DROP)) return; // clearly not degraded: no need to spend tokens on confirmation
    ctx.progress("drift: possible quality drop — running confirmation rounds");
    for (let round = 1; round <= ctx.plan.params.confirmationRounds; round++) {
      await runBenchmarkRound(ctx, { method: "drift", probe: "confirm-benchmark", round });
    }
  },

  analyze: (all, plan) => analyzeDrift(all, plan),
};

/** Full drift analysis. Async because confirmation rounds must be rescored with the deterministic checkers. */
export async function analyzeDrift(all: ProbeRecord[], plan: any): Promise<MethodAnalysis> {
  const findings: Finding[] = [];
  const histRec = all.find((r) => r.probe === "history");
  const hist = histRec?.data as HistoryInput | undefined;
  if (!hist) return { method: "drift", version: DRIFT_VERSION, status: "skipped", summary: "Drift not evaluated.", metrics: {}, findings };
  const cur = await extractTrackedMetrics(all.filter((r) => r.method !== "drift"), plan);
  const m = cur.metrics;
  const series = hist.series;
  const base = hist.baseline;
  const dims: Record<string, any> = {};
  let state: DriftState = "INCONCLUSIVE";
  const reasons: string[] = [];

  /* ---- quality drift ---- */
  const q: Record<string, any> = { available: false };
  const accSeries = series.map((p) => p.metrics["benchmark.accuracy"]).filter((x): x is number => x !== undefined);
  if (accSeries.length) {
    const smooth = ewma([...accSeries, m["benchmark.accuracy"]!].filter((x) => x !== undefined));
    q.ewma = smooth; q.movingAverage = movingAverage(accSeries.concat(m["benchmark.accuracy"] ?? []), 3);
    const histSd = Math.max(stdev(accSeries), 0.02);
    q.cusum = cusumLower(accSeries.concat(m["benchmark.accuracy"] ?? []), mean(accSeries), histSd);
    q.historyMean = mean(accSeries); q.historySd = stdev(accSeries);
  }
  if (base && m["benchmark.n"] !== undefined) {
    const t = twoProportionTest(base.metrics["benchmark.correct"]!, base.metrics["benchmark.n"]!, m["benchmark.correct"]!, m["benchmark.n"]!);
    q.available = true; q.baselineAccuracy = base.metrics["benchmark.accuracy"]; q.currentAccuracy = m["benchmark.accuracy"];
    q.diff = t.diff; q.z = t.z; q.pDegraded = t.pLess; q.pTwoSided = t.pTwoSided;
    const sigDrop = t.pLess < ALPHA && -t.diff >= MIN_DROP;
    const sigGain = t.pLess > 1 - ALPHA && t.diff >= MIN_DROP;
    // confirmation rounds
    const rounds = new Map<number, ProbeRecord[]>();
    all.filter((r) => r.method === "drift" && r.probe === "confirm-benchmark").forEach((r) => { const k = (r.item as any)?.round ?? 0; (rounds.get(k) ?? rounds.set(k, []).get(k)!).push(r); });
    const confirmations: any[] = [];
    for (const [round, recs] of [...rounds.entries()].sort((a, b) => a[0] - b[0])) {
      const s = summarizeScores(await scoreBenchmark(recs.concat(all.filter((r) => r.probe === "judge" && r.method === "drift")), round));
      if (!s.n) continue;
      const tt = twoProportionTest(base.metrics["benchmark.correct"]!, base.metrics["benchmark.n"]!, s.correct, s.n);
      confirmations.push({ round, accuracy: s.overall.value, n: s.n, diff: tt.diff, pDegraded: tt.pLess, degraded: tt.pLess < ALPHA * 2 && -tt.diff >= MIN_DROP * 0.6 });
    }
    q.confirmations = confirmations;
    const need = Math.max(0, plan.params.confirmationRounds ?? 0);
    if (sigDrop || (!sigGain && -t.diff >= MIN_DROP && t.pLess < ALPHA * 2)) {
      const confirmed = confirmations.length >= need && need > 0 && confirmations.every((c) => c.degraded);
      if (confirmed) { state = "CONFIRMED_DEGRADATION"; reasons.push(`Accuracy fell ${(Math.abs(t.diff) * 100).toFixed(1)} pts vs approved baseline (p=${t.pLess.toFixed(4)}) and ${confirmations.length}/${confirmations.length} confirmation rounds agreed.`); }
      else if (confirmations.length && confirmations.some((c) => !c.degraded)) { state = "NORMAL"; reasons.push(`Initial drop of ${(Math.abs(t.diff) * 100).toFixed(1)} pts was NOT reproduced in confirmation rounds (${confirmations.map((c) => (c.accuracy * 100).toFixed(0) + "%").join(", ")}); treated as normal variation.`); }
      else { state = "POTENTIAL_DEGRADATION"; reasons.push(`Accuracy fell ${(Math.abs(t.diff) * 100).toFixed(1)} pts vs baseline (p=${t.pLess.toFixed(4)}); ${need ? "confirmation incomplete" : "confirmation rounds disabled"}.`); }
    } else if (sigGain) { state = "IMPROVEMENT"; reasons.push(`Accuracy rose ${(t.diff * 100).toFixed(1)} pts vs baseline (p<${ALPHA}).`); }
    else if (m["benchmark.n"]! < 20 || base.metrics["benchmark.n"]! < 20) { state = "INCONCLUSIVE"; reasons.push("Too few scored items for a reliable significance test."); }
    else { state = "NORMAL"; reasons.push(`Accuracy change ${(t.diff * 100).toFixed(1)} pts is within normal variation (p=${t.pTwoSided.toFixed(3)}).`); }
    if (q.cusum?.alarmAt !== null && q.cusum?.alarmAt !== undefined && state === "NORMAL") reasons.push("CUSUM shows a slow downward trend across history; monitor.");
  } else reasons.push(base ? "Benchmark evidence missing in this run." : "No approved baseline: quality drift cannot be assessed.");
  dims.quality = q;

  /* ---- behavioral / reasoning / tokenizer / configuration drift via fingerprints ---- */
  const lastFp = (k: string) => { for (let i = series.length - 1; i >= 0; i--) if (series[i]!.fingerprints[k]) return series[i]!.fingerprints[k]; return undefined; };
  const baseFp = (k: string) => base?.fingerprints[k] ?? lastFp(k);
  const fpChange = (k: string) => (cur.fingerprints[k] && baseFp(k) ? cur.fingerprints[k] !== baseFp(k) : null);
  dims.tokenizer = { changed: fpChange("tokenizer") };
  dims.behavioral = { changed: fpChange("onetoken"), meanJs: m["similarity.meanJs"] ?? null, exactMatch: m["similarity.exactMatch"] ?? null, exactMatchBaseline: base?.metrics["similarity.exactMatch"] ?? null };
  dims.reasoning = { changed: fpChange("reasoning"), share: m["similarity.reasoningShare"] ?? null, baselineShare: base?.metrics["similarity.reasoningShare"] ?? null };
  dims.configuration = { deploymentChanged: fpChange("deployment"), quantDisclosureChanged: fpChange("quantDisclosure") };
  if (dims.tokenizer.changed) findings.push({ id: "drift.tokenizer", severity: "high", title: "Tokenizer fingerprint changed", detail: "Prompt-token accounting for the tokenizer stress set differs from the baseline/previous run.", evidenceRefs: [] });
  if (dims.behavioral.changed && base) findings.push({ id: "drift.behavior", severity: "medium", title: "Behavioral fingerprint changed", detail: "First-token fingerprint differs from the baseline/previous run.", evidenceRefs: [] });
  if (dims.reasoning.changed) findings.push({ id: "drift.reasoning", severity: "medium", title: "Reasoning behavior changed", detail: "Presence/amount of reasoning traces differs from earlier runs.", evidenceRefs: [] });
  if (dims.configuration.deploymentChanged) findings.push({ id: "drift.configuration", severity: "high", title: "Deployment configuration changed", detail: "Observable deployment snapshot differs from the previous run.", evidenceRefs: [] });
  if (dims.configuration.quantDisclosureChanged) findings.push({ id: "drift.quantization", severity: "high", title: "Quantization disclosure changed", detail: "Declared/disclosed precision information differs from the previous run.", evidenceRefs: [] });
  if (dims.behavioral.meanJs != null && base?.metrics["similarity.meanJs"] != null && dims.behavioral.meanJs - base.metrics["similarity.meanJs"] > 0.05)
    findings.push({ id: "drift.js", severity: "medium", title: "Divergence from reference grew", detail: `Mean first-token JS divergence ${dims.behavioral.meanJs.toFixed(3)} vs baseline ${base.metrics["similarity.meanJs"].toFixed(3)}.`, evidenceRefs: [] });

  /* ---- performance drift (Mann-Whitney on latency samples is not available historically; use robust z of medians) ---- */
  const perf: Record<string, any> = {};
  for (const [k, dir] of [["performance.ttftP50", "lower_is_better"], ["performance.tpsP50", "higher_is_better"], ["performance.totalP95", "lower_is_better"]] as const) {
    const h = series.map((p) => p.metrics[k]).filter((x): x is number => x !== undefined);
    if (m[k] === undefined || h.length < 3) { perf[k] = { available: false }; continue; }
    const med = median(h), mad = median(h.map((x) => Math.abs(x - med))) * 1.4826 || Math.max(1e-9, med * 0.05);
    const z = (m[k]! - med) / mad;
    const worse = dir === "lower_is_better" ? z : -z;
    const rel = med ? (m[k]! - med) / med : 0;
    perf[k] = { available: true, current: m[k], historyMedian: med, robustZ: z, relativeChange: rel, degraded: worse > 3 && Math.abs(rel) > 0.25 };
    if (perf[k].degraded) findings.push({ id: `drift.${k}`, severity: "medium", title: `Performance deteriorated: ${k.replace("performance.", "")}`, detail: `${m[k]!.toFixed(1)} vs historical median ${med.toFixed(1)} (${(rel * 100).toFixed(0)}%, robust z=${z.toFixed(1)}). Not evidence of lower quality.`, evidenceRefs: [] });
  }
  dims.performance = perf;
  const availSeries = series.map((p) => p.metrics["performance.availability"]).filter((x): x is number => x !== undefined);
  dims.availability = { current: m["performance.availability"] ?? null, historyMean: availSeries.length ? mean(availSeries) : null };

  const trend = series.concat([{ runId: "current", at: new Date().toISOString(), metrics: m, fingerprints: cur.fingerprints, configDigest: null } as HistoryPoint]).map((p) => ({ at: p.at, accuracy: p.metrics["benchmark.accuracy"] ?? null, exactMatch: p.metrics["similarity.exactMatch"] ?? null, ttftP50: p.metrics["performance.ttftP50"] ?? null, tpsP50: p.metrics["performance.tpsP50"] ?? null }));
  if (state === "CONFIRMED_DEGRADATION" || state === "POTENTIAL_DEGRADATION")
    findings.unshift({ id: "drift.quality", severity: state === "CONFIRMED_DEGRADATION" ? "critical" : "medium", title: state === "CONFIRMED_DEGRADATION" ? "Confirmed quality degradation" : "Possible quality degradation", detail: reasons.join(" "), evidenceRefs: all.filter((r) => r.probe === "confirm-benchmark").slice(0, 5).map((r) => r.id) });
  findings.push({ id: "drift.caveat", severity: "info", title: "Interpretation", detail: "Drift states describe change relative to the approved baseline and history; they do not identify the cause (quantization, routing, engine upgrade, or sampling changes are all possible).", evidenceRefs: [] });

  return {
    method: "drift", version: DRIFT_VERSION, status: base ? "ok" : "insufficient", summary: `${state.replace("_", " ")}${reasons[0] ? " — " + reasons[0] : ""}`,
    metrics: { state, reasons, dimensions: dims, historyLength: series.length, hasBaseline: !!base, baselineRunId: hist.baselineRunId, trend, tracked: m },
    findings, fingerprints: cur.fingerprints,
  };
}
