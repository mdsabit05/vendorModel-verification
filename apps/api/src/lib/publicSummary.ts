/**
 * The short, public-facing view of a run: a bottom line, a few key numbers, accuracy by topic and the main concerns.
 * Built from stored analysis on request, and the only thing viewers receive: the full report text and raw evidence
 * never leave the admin side.
 */
export type Tone = "ok" | "info" | "bad" | "crit";
export interface PublicSummary {
  status: { label: string; tone: Tone; blurb: string };
  facts: { label: string; value: string; detail: string }[];
  topics: { name: string; value: number }[];
  concerns: { severity: string; title: string }[];
}

const pct = (x: number, d = 1) => `${(x * 100).toFixed(d)}%`;
const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

export function buildPublicSummary(verdict: string | null, analysis: any): PublicSummary {
  const a = analysis ?? {};
  const bench = a.benchmark?.metrics, perf = a.performance?.metrics, integ = a.integrity?.metrics;
  const facts: PublicSummary["facts"] = [];

  const acc = bench?.accuracy;
  if (isNum(acc?.value) && isNum(bench?.n) && bench.n > 0) facts.push({ label: "Test accuracy", value: pct(acc.value), detail: `${bench.correct} of ${bench.n} test questions answered correctly` });
  if (isNum(perf?.ttftMs?.p50)) facts.push({ label: "Response time", value: `${(perf.ttftMs.p50 / 1000).toFixed(2)} s`, detail: "typical wait for the first words" });
  if (isNum(perf?.tokensPerSecond?.p50)) facts.push({ label: "Writing speed", value: `${Math.round(perf.tokensPerSecond.p50)} tokens/s`, detail: "typical speed once it starts answering" });
  if (isNum(perf?.availability) && isNum(perf?.requests)) facts.push({ label: "Reliability", value: pct(perf.availability, 0), detail: `${perf.succeeded} of ${perf.requests} requests succeeded` });
  if (isNum(integ?.passed) && isNum(integ?.failed) && integ.passed + integ.failed > 0)
    facts.push({ label: "Matches what is advertised", value: `${integ.passed} of ${integ.passed + integ.failed}`, detail: integ.failed ? `${integ.failed} deployment check${integ.failed === 1 ? "" : "s"} did not match` : "deployment checks passed" });
  if (Array.isArray(perf?.context) && perf.context.length) {
    const found = perf.context.filter((c: any) => c?.retrieved).length;
    facts.push({ label: "Long-prompt recall", value: `${found} of ${perf.context.length}`, detail: "facts found hidden in long prompts" });
  }

  const qm = a.quantization?.metrics;
  if (a.quantization?.status === "ok" && qm) {
    const cls = a.quantization.evidenceClass as string | undefined;
    const bm = qm.behavior ?? {};
    const diff = isNum(bm.meanJs) && bm.pairs > 0 ? (bm.diverges ? "Behaves differently from the original model" : "Behaves like the original model") : null;
    const declared = qm.declared ? `declared ${qm.declared}` : "no precision declared";
    const value = cls === "VERIFIED" ? "Verified" : cls === "BEHAVIORALLY_SUSPECTED" ? "Suspicious" : cls === "VENDOR_DECLARED" ? "Vendor-stated" : "Unknown";
    facts.push({ label: "Compression (quantization)", value, detail: [diff, declared].filter(Boolean).join(" · ") });
  }

  const topics = Object.entries((bench?.categories ?? {}) as Record<string, { value?: number }>)
    .filter(([, v]) => isNum(v?.value))
    .map(([name, v]) => ({ name: name.replaceAll("_", " "), value: v.value as number }));

  const seen = new Set<string>();
  const concerns: PublicSummary["concerns"] = [];
  for (const m of ["integrity", "benchmark", "quantization", "performance", "drift", "similarity"]) {
    for (const f of a[m]?.findings ?? []) {
      if (!["critical", "high", "medium"].includes(f.severity) || seen.has(f.title)) continue;
      seen.add(f.title); concerns.push({ severity: f.severity, title: String(f.title) });
    }
  }
  const rank: Record<string, number> = { critical: 0, high: 1, medium: 2 };
  concerns.sort((x, y) => rank[x.severity]! - rank[y.severity]!);

  const accSentence = isNum(acc?.value) ? ` It answered ${pct(acc.value)} of the test questions correctly.` : "";
  let status: PublicSummary["status"];
  switch (verdict) {
    case "CONSISTENT": status = { label: "Good", tone: "ok", blurb: `Results match what is expected for this model.${accSentence}` }; break;
    case "DEGRADED": status = { label: "Quality has dropped", tone: "bad", blurb: `Results are worse than the approved earlier result.${accSentence}` }; break;
    case "INCONSISTENT": status = { label: "Issues found", tone: "bad", blurb: `Some checks did not match what the vendor advertises or earlier results.${accSentence}` }; break;
    case "UNREACHABLE": status = { label: "Could not be tested", tone: "crit", blurb: "The vendor's service could not be reached during testing." }; break;
    default: status = { label: "Tested, not yet compared", tone: "info", blurb: `The tests ran and the numbers below are real, but this model has not been compared with a trusted reference model or an earlier approved run, so it is not rated good or bad yet.${accSentence}` };
  }
  return { status, facts, topics, concerns };
}
