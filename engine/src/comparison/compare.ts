import type { Method } from "@vv/shared-types";
import type { EvidenceArtifact } from "@vv/validators";
import { digestOf } from "../core/canonical";
import { mannWhitney, median, twoProportionTest } from "../core/stats";
import type { MethodAnalysis } from "../core/types";
import { analyzeAll } from "../verifiers";

export interface CompatIssue { check: string; severity: "blocking" | "warning"; scope: Method[] | "all"; detail: string }
export interface Comparison {
  compatible: boolean;
  comparableMethods: Method[];
  issues: CompatIssue[];
  baselineArtifact: string;
  currentArtifact: string;
  deltas: Record<string, any>;
  changes: { method: Method; kind: string; severity: "info" | "low" | "medium" | "high" | "critical"; detail: string; previous?: unknown; current?: unknown }[];
}

const ALL: Method[] = ["benchmark", "quantization", "similarity", "performance", "drift", "integrity"];

/** Compatibility gate: never silently compare experiments that differ. */
export function checkCompatibility(a: EvidenceArtifact, b: EvidenceArtifact): CompatIssue[] {
  const issues: CompatIssue[] = [];
  const pa = a.plan, pb = b.plan;
  if (pa.suiteKey !== pb.suiteKey) issues.push({ check: "suite", severity: "blocking", scope: ["benchmark"], detail: `Different test suites: ${pa.suiteKey} vs ${pb.suiteKey}.` });
  else if (pa.suiteVersion !== pb.suiteVersion) issues.push({ check: "suite-version", severity: "blocking", scope: ["benchmark"], detail: `Suite version differs: ${pa.suiteVersion} vs ${pb.suiteVersion}.` });
  else if (pa.suiteDigest !== pb.suiteDigest) issues.push({ check: "suite-digest", severity: "blocking", scope: ["benchmark"], detail: "Suite content digest differs under the same version (suite edited without a version bump)." });
  if (pa.target.declaredModel !== pb.target.declaredModel) issues.push({ check: "model-identity", severity: "blocking", scope: "all", detail: `Declared model differs: ${pa.target.declaredModel} vs ${pb.target.declaredModel}.` });
  if (pa.target.claimedRevision !== pb.target.claimedRevision) issues.push({ check: "model-revision", severity: "blocking", scope: ["benchmark", "similarity"], detail: `Claimed revision differs: ${pa.target.claimedRevision ?? "none"} vs ${pb.target.claimedRevision ?? "none"}. Quality deltas would confound a revision change with drift.` });
  if (pa.reference?.revision !== pb.reference?.revision || pa.reference?.repo !== pb.reference?.repo) issues.push({ check: "reference-revision", severity: "blocking", scope: ["similarity", "quantization"], detail: "Approved reference checkpoint differs between runs." });
  else if (pa.reference?.snapshotDigest !== pb.reference?.snapshotDigest) issues.push({ check: "reference-snapshot", severity: "warning", scope: ["similarity", "quantization"], detail: "Reference snapshot digest differs between runs." });
  for (const k of ["temperature", "seed", "maxTokens", "samplesPerItem"] as const)
    if (pa.params[k] !== pb.params[k]) issues.push({ check: `param-${k}`, severity: "blocking", scope: ["benchmark", "similarity"], detail: `Request parameter ${k} differs: ${pa.params[k]} vs ${pb.params[k]}.` });
  for (const k of ["determinismRepeats", "performanceRequests", "performanceConcurrency"] as const)
    if (pa.params[k] !== pb.params[k]) issues.push({ check: `param-${k}`, severity: "warning", scope: k.startsWith("perf") ? ["performance"] : ["similarity"], detail: `Plan parameter ${k} differs: ${pa.params[k]} vs ${pb.params[k]}.` });
  if (digestOf(pa.params.contextProbeTokens) !== digestOf(pb.params.contextProbeTokens)) issues.push({ check: "param-contextProbeTokens", severity: "blocking", scope: ["performance"], detail: "Context probe sizes differ." });
  for (const m of ALL) {
    const va = pa.probeVersions[m], vb = pb.probeVersions[m];
    if (pa.methods.includes(m) && pb.methods.includes(m) && va !== vb) issues.push({ check: `probe-version-${m}`, severity: "blocking", scope: [m], detail: `Probe version for ${m} differs: ${va} vs ${vb}.` });
    if (pa.methods.includes(m) !== pb.methods.includes(m)) issues.push({ check: `method-set-${m}`, severity: "warning", scope: [m], detail: `Method ${m} was run in only one of the two experiments.` });
  }
  if (a.configDigest !== b.configDigest) {
    const differing = ["baseUrl", "claimedPrecision", "claimedQuantMethod", "declaredContextWindow"].filter((k) => (pa.target as any)[k] !== (pb.target as any)[k]);
    issues.push({ check: "config-digest", severity: "warning", scope: "all", detail: `Experiment configuration digest differs${differing.length ? ` (deployment fields changed: ${differing.join(", ")})` : ""}.` });
  }
  return issues;
}

export async function compareArtifacts(base: EvidenceArtifact, cur: EvidenceArtifact, pre?: { base?: Partial<Record<Method, MethodAnalysis>>; cur?: Partial<Record<Method, MethodAnalysis>> }): Promise<Comparison> {
  const issues = checkCompatibility(base, cur);
  const blockedAll = issues.some((i) => i.severity === "blocking" && i.scope === "all");
  const blocked = new Set<Method>(issues.filter((i) => i.severity === "blocking" && Array.isArray(i.scope)).flatMap((i) => i.scope as Method[]));
  const both = ALL.filter((m) => base.plan.methods.includes(m) && cur.plan.methods.includes(m));
  const comparable = blockedAll ? [] : both.filter((m) => !blocked.has(m));
  const A = pre?.base ?? (await analyzeAll(base.probes, base.plan)), B = pre?.cur ?? (await analyzeAll(cur.probes, cur.plan));
  const deltas: Record<string, any> = {};
  const changes: Comparison["changes"] = [];

  if (comparable.includes("benchmark") && A.benchmark?.metrics.n && B.benchmark?.metrics.n) {
    const a = A.benchmark.metrics, b = B.benchmark.metrics;
    const t = twoProportionTest(a.correct, a.n, b.correct, b.n);
    deltas.benchmark = { baseline: a.accuracy, current: b.accuracy, diff: t.diff, z: t.z, pDegraded: t.pLess, pTwoSided: t.pTwoSided,
      categories: Object.fromEntries(Object.keys({ ...a.categories, ...b.categories }).map((c) => [c, { baseline: a.categories[c]?.value ?? null, current: b.categories[c]?.value ?? null, diff: a.categories[c] && b.categories[c] ? b.categories[c].value - a.categories[c].value : null }])),
      flipped: flips(a.items, b.items) };
    if (t.pLess < 0.05 && -t.diff >= 0.05) changes.push({ method: "benchmark", kind: "accuracy_drop", severity: -t.diff >= 0.15 ? "high" : "medium", detail: `Accuracy ${(a.accuracy.value * 100).toFixed(1)}% → ${(b.accuracy.value * 100).toFixed(1)}% (p=${t.pLess.toFixed(4)}).`, previous: a.accuracy.value, current: b.accuracy.value });
  }
  if (comparable.includes("similarity") && A.similarity?.status === "ok" && B.similarity?.status === "ok") {
    const a = A.similarity.metrics, b = B.similarity.metrics;
    deltas.similarity = { exactMatch: [a.exact?.exactMatch, b.exact?.exactMatch], semantic: [a.semantic?.mean, b.semantic?.mean], meanJs: [a.oneToken?.meanJs, b.oneToken?.meanJs], tokenizerMismatches: [a.tokenizer?.mismatches, b.tokenizer?.mismatches] };
    if (A.similarity.fingerprints?.tokenizer && B.similarity.fingerprints?.tokenizer && A.similarity.fingerprints.tokenizer !== B.similarity.fingerprints.tokenizer)
      changes.push({ method: "similarity", kind: "tokenizer_fingerprint", severity: "high", detail: "Tokenizer fingerprint changed between runs." });
    if (a.oneToken?.meanJs != null && b.oneToken?.meanJs != null && b.oneToken.meanJs - a.oneToken.meanJs > 0.05)
      changes.push({ method: "similarity", kind: "token_distribution", severity: "medium", detail: `First-token JS divergence from reference rose ${a.oneToken.meanJs.toFixed(3)} → ${b.oneToken.meanJs.toFixed(3)}.`, previous: a.oneToken.meanJs, current: b.oneToken.meanJs });
  }
  if (comparable.includes("quantization") && A.quantization && B.quantization) {
    deltas.quantization = { baseline: A.quantization.evidenceClass, current: B.quantization.evidenceClass, disclosureChanged: A.quantization.fingerprints?.quantDisclosure !== B.quantization.fingerprints?.quantDisclosure, baselineDisclosure: A.quantization.metrics.disclosure, currentDisclosure: B.quantization.metrics.disclosure };
    if (deltas.quantization.disclosureChanged) changes.push({ method: "quantization", kind: "disclosure_change", severity: "high", detail: "Quantization disclosures changed between runs.", previous: A.quantization.metrics.disclosure, current: B.quantization.metrics.disclosure });
    else if (A.quantization.evidenceClass !== B.quantization.evidenceClass) changes.push({ method: "quantization", kind: "evidence_class", severity: "medium", detail: `Evidence class ${A.quantization.evidenceClass} → ${B.quantization.evidenceClass}.` });
  }
  if (comparable.includes("performance") && A.performance?.status === "ok" && B.performance?.status === "ok") {
    const a = A.performance.metrics, b = B.performance.metrics;
    const lat = mannWhitney(a.latencySamples?.total ?? [], b.latencySamples?.total ?? []);
    const ttft = mannWhitney(a.latencySamples?.ttft ?? [], b.latencySamples?.ttft ?? []);
    const rel = (x?: number, y?: number) => (x && y !== undefined ? (y - x) / x : null);
    deltas.performance = { ttftP50: [a.ttftMs?.p50, b.ttftMs?.p50], tpsP50: [a.tokensPerSecond?.p50, b.tokensPerSecond?.p50], totalP95: [a.totalLatencyMs?.p95, b.totalLatencyMs?.p95], availability: [a.availability, b.availability], ttftRelChange: rel(a.ttftMs?.p50, b.ttftMs?.p50), tpsRelChange: rel(a.tokensPerSecond?.p50, b.tokensPerSecond?.p50), latencyMannWhitneyP: lat.p, ttftMannWhitneyP: ttft.p, medianLatency: [median(a.latencySamples?.total ?? []), median(b.latencySamples?.total ?? [])] };
    const worse = (deltas.performance.ttftRelChange ?? 0) > 0.5 && (ttft.p < 0.05 || Number.isNaN(ttft.p));
    const slower = (deltas.performance.tpsRelChange ?? 0) < -0.4;
    if (worse || slower) changes.push({ method: "performance", kind: "performance_deterioration", severity: "medium", detail: `TTFT p50 ${fmt(a.ttftMs?.p50)} → ${fmt(b.ttftMs?.p50)} ms; tokens/s p50 ${fmt(a.tokensPerSecond?.p50)} → ${fmt(b.tokensPerSecond?.p50)}. Not evidence of lower quality.` });
    if (b.availability < a.availability - 0.1) changes.push({ method: "performance", kind: "availability_drop", severity: "high", detail: `Availability ${(a.availability * 100).toFixed(0)}% → ${(b.availability * 100).toFixed(0)}%.` });
  }
  if (comparable.includes("integrity") && A.integrity?.status === "ok" && B.integrity?.status === "ok") {
    const a = A.integrity.metrics, b = B.integrity.metrics;
    deltas.integrity = { baselineDigest: a.snapshotDigest, currentDigest: b.snapshotDigest, changed: a.snapshotDigest !== b.snapshotDigest, keys: Object.keys(b.snapshot).filter((k) => digestOf(a.snapshot[k]) !== digestOf(b.snapshot[k])) };
    if (deltas.integrity.changed) changes.push({ method: "integrity", kind: "configuration_change", severity: "high", detail: `Deployment snapshot changed in: ${deltas.integrity.keys.join(", ")}.` });
  }
  return { compatible: !issues.some((i) => i.severity === "blocking"), comparableMethods: comparable, issues, baselineArtifact: base.artifactId, currentArtifact: cur.artifactId, deltas, changes };
}
const fmt = (x?: number) => (x === undefined || x === null ? "n/a" : x.toFixed(0));
function flips(a: any[], b: any[]) {
  const ma = new Map(a.map((i) => [i.itemId, i.pass])), out: { itemId: string; from: boolean | null; to: boolean | null }[] = [];
  for (const i of b) if (ma.has(i.itemId) && ma.get(i.itemId) !== i.pass) out.push({ itemId: i.itemId, from: ma.get(i.itemId) ?? null, to: i.pass });
  return out;
}
