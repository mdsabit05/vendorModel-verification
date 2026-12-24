import type { Method, RunVerdict, Severity, VerdictDimension } from "@vv/shared-types";
import type { MethodAnalysis } from "../core/types";

type A = Partial<Record<Method, MethodAnalysis>>;
const dim = (label: string, state: string, summary: string, reasons: string[] = [], evidenceRefs: string[] = []): VerdictDimension => ({ label, state, summary, reasons, evidenceRefs });

/** Four separate dimensions; deliberately no blended score. Every state carries reasons + evidence refs. */
export function computeVerdict(a: A): RunVerdict {
  const refs = (m: Method) => (a[m]?.findings ?? []).filter((f) => f.severity !== "info").flatMap((f) => f.evidenceRefs).slice(0, 8);

  // service health
  const p = a.performance;
  let health: VerticalState;
  if (!p || p.status === "skipped") health = { state: "UNKNOWN", summary: "Performance method not run.", reasons: [] };
  else if (p.metrics?.answeredWithErrors) health = { state: "IMPAIRED", summary: p.summary, reasons: [p.summary] };
  else if (p.status === "unreachable") health = { state: "UNREACHABLE", summary: p.summary, reasons: [p.summary] };
  else {
    const av = p.metrics.availability as number;
    health = av < 0.9 ? { state: "IMPAIRED", summary: `Availability ${(av * 100).toFixed(0)}%.`, reasons: [`${p.metrics.failed} of ${p.metrics.requests} requests failed (${p.metrics.timeouts} timeouts).`] }
      : { state: "HEALTHY", summary: p.summary, reasons: [] };
  }
  // quality
  const d = a.drift, b = a.benchmark;
  let quality: VerticalState;
  if (b?.status === "unreachable") quality = { state: "INCONCLUSIVE", summary: "Benchmark requests failed.", reasons: [b.summary] };
  else if (!b || b.status === "skipped") quality = { state: "INCONCLUSIVE", summary: "Benchmark not run.", reasons: [] };
  else if (!d || d.status !== "ok") quality = { state: "INCONCLUSIVE", summary: `${b.summary} No approved baseline to compare against.`, reasons: ["Approve a baseline run to enable drift detection."] };
  else {
    const s = d.metrics.state as string;
    quality = { state: s === "NORMAL" ? "CONSISTENT" : s === "CONFIRMED_DEGRADATION" ? "DEGRADED" : s === "POTENTIAL_DEGRADATION" ? "POTENTIAL_DEGRADATION" : s === "IMPROVEMENT" ? "IMPROVED" : "INCONCLUSIVE", summary: `${b.summary} Drift: ${d.metrics.reasons?.[0] ?? s}`, reasons: d.metrics.reasons ?? [] };
  }
  // deployment confidence
  const i = a.integrity;
  let conf: VerticalState;
  if (!i || i.status === "skipped") conf = { state: "UNKNOWN", summary: "Integrity method not run.", reasons: [] };
  else if (i.status === "unreachable") conf = { state: "UNKNOWN", summary: i.summary, reasons: [i.summary] };
  else {
    const m = i.metrics, failures = (m.checks as any[]).filter((c) => c.status === "fail");
    conf = failures.length ? { state: "LOW", summary: `${failures.length} inconsistency(ies) with the declared deployment.`, reasons: failures.map((c) => `${c.label}: ${c.detail}`) }
      : m.unknown / m.checks.length > 0.5 ? { state: "MEDIUM", summary: "Most checks could not be confirmed (vendor discloses little).", reasons: [i.summary] }
      : { state: "HIGH", summary: i.summary, reasons: [] };
  }
  // quantization evidence
  const q = a.quantization;
  const qState = q?.evidenceClass ?? "UNKNOWN";
  const quant: VerticalState = q && q.status === "ok"
    ? { state: qState, summary: q.summary, reasons: [...(q.metrics.rationale ?? []), ...(q.metrics.contradictions ?? [])] }
    : { state: "UNKNOWN", summary: "No quantization evidence.", reasons: [] };

  const contradictions = (q?.metrics.contradictions as string[] | undefined) ?? [];
  const reasons: string[] = [];
  let overall: RunVerdict["overall"];
  if (health.state === "UNREACHABLE") { overall = "UNREACHABLE"; reasons.push("The endpoint did not answer requests."); }
  else if (quality.state === "DEGRADED") { overall = "DEGRADED"; reasons.push(...quality.reasons.slice(0, 2)); }
  else if (conf.state === "LOW" || contradictions.length) { overall = "INCONSISTENT"; reasons.push(...conf.reasons.slice(0, 3), ...contradictions.slice(0, 2)); }
  else if (quality.state === "INCONCLUSIVE" || quality.state === "POTENTIAL_DEGRADATION") { overall = "INCONCLUSIVE"; reasons.push(quality.state === "POTENTIAL_DEGRADATION" ? "Possible quality drop not yet confirmed." : quality.summary); }
  else { overall = "CONSISTENT"; reasons.push("No significant change from the approved baseline and no deployment inconsistencies were found."); }

  return {
    overall, overallReasons: reasons,
    dimensions: {
      quality: dim("Model quality", quality.state, quality.summary, quality.reasons, [...refs("drift"), ...refs("benchmark")]),
      deploymentConfidence: dim("Deployment confidence", conf.state, conf.summary, conf.reasons, refs("integrity")),
      quantizationEvidence: dim("Quantization evidence", quant.state, quant.summary, quant.reasons, refs("quantization")),
      serviceHealth: dim("Service health", health.state, health.summary, health.reasons, refs("performance")),
    },
  };
}
interface VerticalState { state: string; summary: string; reasons: string[] }

/* ------------------------------------------------------------------ */

export interface AlertDraft {
  type: "quality_degradation" | "fingerprint_change" | "configuration_change" | "quantization_disclosure_change" | "performance_deterioration" | "endpoint_unavailable";
  severity: Severity;
  title: string;
  change: string;
  previous: unknown;
  current: unknown;
  evidence: string[];
}

/** Turn analyses into alert drafts. Only CONFIRMED quality degradation alerts (confirmation tests reduce false alarms). */
export function deriveAlerts(a: A): AlertDraft[] {
  const out: AlertDraft[] = [];
  const d = a.drift?.metrics, dims = d?.dimensions;
  const perf = a.performance;
  if (perf?.status === "unreachable") out.push({ type: "endpoint_unavailable", severity: "critical", title: "Endpoint unavailable", change: perf.summary, previous: { availability: "previous runs reachable" }, current: { availability: 0 }, evidence: perf.findings.flatMap((f) => f.evidenceRefs).slice(0, 5) });
  if (d?.state === "CONFIRMED_DEGRADATION") out.push({ type: "quality_degradation", severity: "critical", title: "Confirmed quality degradation", change: (d.reasons as string[]).join(" "), previous: { accuracy: dims.quality.baselineAccuracy }, current: { accuracy: dims.quality.currentAccuracy, confirmations: dims.quality.confirmations }, evidence: a.drift!.findings.flatMap((f) => f.evidenceRefs).slice(0, 8) });
  const fpc = [dims?.tokenizer?.changed && "tokenizer", dims?.behavioral?.changed && "first-token behavior", dims?.reasoning?.changed && "reasoning behavior"].filter(Boolean) as string[];
  if (fpc.length) out.push({ type: "fingerprint_change", severity: dims.tokenizer?.changed ? "high" : "medium", title: "Behavioral fingerprint changed", change: `Changed: ${fpc.join(", ")}.`, previous: "fingerprint of previous run/baseline", current: "new fingerprint", evidence: [] });
  if (dims?.configuration?.deploymentChanged) out.push({ type: "configuration_change", severity: "high", title: "Deployment configuration changed", change: `Changed keys: ${(a.integrity?.metrics.changedKeys as string[] | undefined)?.join(", ") || "see snapshot"}.`, previous: "previous deployment snapshot", current: a.integrity?.metrics.snapshot, evidence: a.integrity?.findings.flatMap((f) => f.evidenceRefs).slice(0, 5) ?? [] });
  if (dims?.configuration?.quantDisclosureChanged) out.push({ type: "quantization_disclosure_change", severity: "high", title: "Quantization disclosure changed", change: "Declared or disclosed precision information differs from the previous run.", previous: "previous disclosure", current: a.quantization?.metrics.disclosure, evidence: [] });
  const pd = Object.entries<any>(dims?.performance ?? {}).filter(([, v]) => v.degraded);
  if (pd.length) out.push({ type: "performance_deterioration", severity: "medium", title: "API performance deteriorated", change: pd.map(([k, v]) => `${k.replace("performance.", "")}: ${v.current.toFixed(0)} vs median ${v.historyMedian.toFixed(0)}`).join("; "), previous: Object.fromEntries(pd.map(([k, v]) => [k, v.historyMedian])), current: Object.fromEntries(pd.map(([k, v]) => [k, v.current])), evidence: [] });
  else if (perf?.status === "ok" && perf.metrics.availability < 0.8) out.push({ type: "performance_deterioration", severity: "high", title: "Elevated error rate", change: `Availability ${(perf.metrics.availability * 100).toFixed(0)}%.`, previous: dims?.availability?.historyMean ?? null, current: perf.metrics.availability, evidence: perf.findings.flatMap((f) => f.evidenceRefs).slice(0, 5) });
  return out;
}
