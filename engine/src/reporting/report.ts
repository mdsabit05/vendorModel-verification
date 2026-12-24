import type { RunVerdict } from "@vv/shared-types";
import { METHOD_LABELS, describeConfig } from "@vv/shared-types";
import type { EvidenceArtifact } from "@vv/validators";
import type { Comparison } from "../comparison/compare";
import type { JudgeClient, MethodAnalysis } from "../core/types";

const pct = (x?: number | null, d = 1) => (x === null || x === undefined || Number.isNaN(x) ? "n/a" : (x * 100).toFixed(d) + "%");
const num = (x?: number | null, d = 1) => (x === null || x === undefined || Number.isNaN(x) ? "n/a" : x.toFixed(d));

export interface ReportInput {
  vendorName: string; modelName: string; deploymentLabel: string;
  artifact: EvidenceArtifact; analyses: Partial<Record<string, MethodAnalysis>>; verdict: RunVerdict; comparison?: Comparison | null; aiSummary?: string | null;
}

/** Private, per-vendor report. Ten sections, each traceable to evidence records. */
export function renderReportMarkdown(r: ReportInput): string {
  const { artifact: art, analyses: A, verdict: v } = r;
  const p = art.plan, L: string[] = [];
  const b = A.benchmark, q = A.quantization, s = A.similarity, pf = A.performance, d = A.drift, i = A.integrity;
  L.push(`# Verification report — ${r.vendorName} / ${r.modelName}`, "", `Deployment **${r.deploymentLabel}** · generated ${art.createdAt}`, "");
  L.push("## 1. Vendor and model", "", `| Field | Value |`, `|---|---|`, `| Vendor | ${r.vendorName} |`, `| Model | ${r.modelName} |`, `| Declared model id | \`${p.target.declaredModel}\` |`, `| Endpoint | ${p.target.baseUrl} |`, `| Claimed revision | ${p.target.claimedRevision ?? "—"} |`, `| Claimed precision / method | ${p.target.claimedPrecision ?? "—"} / ${p.target.claimedQuantMethod ?? "—"} |`, `| Declared context window | ${p.target.declaredContextWindow ?? "—"} |`, `| Reference | ${p.reference ? `${p.reference.kind} ${p.reference.repo ?? ""}@${p.reference.revision ?? "?"}` : "none"} |`, "");
  L.push("## 2. Verification configuration", "", ...describeConfig({ suiteKey: p.suiteKey, suiteVersion: p.suiteVersion, methods: p.methods, temperature: p.params.temperature, seed: p.params.seed ?? null, maxTokens: p.params.maxTokens, samplesPerItem: p.params.samplesPerItem }), "");
  L.push("## 3. Benchmark accuracy", "");
  if (b?.status === "ok") {
    const m = b.metrics;
    L.push(`**${pct(m.accuracy.value)}** (${m.correct}/${m.n} correct, 95% CI ${pct(m.accuracy.low)}–${pct(m.accuracy.high)}). ${pct(m.deterministicShare, 0)} of scored items were checked deterministically.`, "", "| Category | Accuracy | 95% CI | n |", "|---|---|---|---|");
    for (const [c, w] of Object.entries<any>(m.categories)) L.push(`| ${c} | ${pct(w.value)} | ${pct(w.low, 0)}–${pct(w.high, 0)} | ${w.n} |`);
    const wrong = (m.items as any[]).filter((x) => x.pass === false);
    if (wrong.length) { L.push("", "Incorrect items:", ""); wrong.slice(0, 15).forEach((x) => L.push(`- \`${x.itemId}\` — ${x.detail}${x.extracted ? ` (got: \`${String(x.extracted).replace(/\n/g, " ").slice(0, 80)}\`)` : ""}`)); }
  } else L.push(b?.summary ?? "Not run.");
  L.push("", "## 4. Quantization evidence", "");
  if (q?.status === "ok") {
    L.push(`**Evidence class: ${q.evidenceClass}**`, "", ...((q.metrics.rationale as string[]) ?? []).map((x) => `- ${x}`));
    if (q.metrics.inspectedBasis?.length) L.push("", "Inspection basis:", ...q.metrics.inspectedBasis.map((x: string) => `- ${x}`));
    if (q.metrics.referenceInspectedBasis?.length) L.push("", "Official checkpoint (reference repository):", ...q.metrics.referenceInspectedBasis.map((x: string) => `- ${x}`));
    if (q.metrics.hashChecks?.length) L.push("", "Artifact hashes:", ...q.metrics.hashChecks.map((h: any) => `- ${h.file}: **${h.status}** — ${h.detail}`));
    L.push("", `Declared: ${q.metrics.declared ?? "nothing"} · Behavioral divergence from reference: ${q.metrics.behavior.meanJs != null ? `mean JS ${num(q.metrics.behavior.meanJs, 3)} (threshold ${q.metrics.behavior.threshold})` : "not measured"}.`);
  } else L.push(q?.summary ?? "Not run.");
  L.push("", "## 5. Reference similarity", "");
  if (s && s.status !== "skipped") {
    const m = s.metrics;
    L.push(s.summary, "", `- Reference source: ${m.referenceSource}`, `- Exact match: ${pct(m.exact?.exactMatch, 0)} (normalized ${pct(m.exact?.normalizedMatch, 0)})`, `- Semantic similarity: ${m.semantic ? `${num(m.semantic.mean, 3)} (${m.semantic.measure})` : "n/a"}`, `- First-token JS divergence: ${num(m.oneToken?.meanJs, 3)}; top-1 agreement ${pct(m.oneToken?.top1Agreement, 0)}`, `- Tokenizer mismatches: ${m.tokenizer?.mismatches ?? "n/a"}/${m.tokenizer?.compared ?? "n/a"}`, `- Determinism @T=0 (distinct outputs / runs): target ${m.determinism?.target ? `${m.determinism.target.distinct}/${m.determinism.target.runs}` : "n/a"}, reference ${m.determinism?.reference ? `${m.determinism.reference.distinct}/${m.determinism.reference.runs}` : "n/a"}`, `- Token accounting issues: ${m.tokenAccounting?.issues.length ?? 0}/${m.tokenAccounting?.checked ?? 0}`);
  } else L.push("Not run.");
  L.push("", "## 6. Inference performance", "");
  if (pf && pf.status !== "skipped") {
    const m = pf.metrics;
    L.push(pf.summary, "");
    if (m.ttftMs) L.push("| Metric | p50 | p90 | p95 |", "|---|---|---|---|", `| TTFT (ms) | ${num(m.ttftMs.p50, 0)} | ${num(m.ttftMs.p90, 0)} | ${num(m.ttftMs.p95, 0)} |`, `| Total latency (ms) | ${num(m.totalLatencyMs?.p50, 0)} | ${num(m.totalLatencyMs?.p90, 0)} | ${num(m.totalLatencyMs?.p95, 0)} |`, `| TPOT (ms) | ${num(m.tpotMs?.p50)} | ${num(m.tpotMs?.p90)} | ${num(m.tpotMs?.p95)} |`, `| Tokens/s | ${num(m.tokensPerSecond?.p50)} | ${num(m.tokensPerSecond?.p90)} | ${num(m.tokensPerSecond?.p95)} |`, "");
    L.push(`Availability ${pct(m.availability, 0)}, ${m.failed} failed (${m.timeouts} timeouts). Throughput under concurrency: ${m.throughput ? num(m.throughput.tokensPerSecond) + " tok/s" : "n/a"}. Context retrieval accuracy: ${pct(m.contextAccuracy, 0)}.${m.cost ? ` Estimated cost of this run: $${m.cost.totalUsd.toFixed(5)}.` : ""}`);
  } else L.push("Not run.");
  L.push("", "## 7. Drift analysis", "");
  if (d && d.status !== "skipped") {
    L.push(`**State: ${d.metrics.state}**`, "", ...(d.metrics.reasons as string[]).map((x) => `- ${x}`));
    const qd = d.metrics.dimensions?.quality;
    if (qd?.confirmations?.length) L.push("", "Confirmation rounds:", ...qd.confirmations.map((c: any) => `- round ${c.round}: ${pct(c.accuracy)} (n=${c.n}) — ${c.degraded ? "still degraded" : "recovered"}`));
    if (r.comparison) L.push("", `Baseline comparison: ${r.comparison.compatible ? "compatible experiments" : "**INCOMPATIBLE** experiments"}.`, ...r.comparison.issues.map((x) => `- [${x.severity}] ${x.detail}`), ...r.comparison.changes.map((x) => `- change (${x.severity}): ${x.detail}`));
  } else L.push("Not run.");
  L.push("", "## 8. Deployment integrity", "");
  if (i && i.status !== "skipped") {
    L.push(i.summary, "", "| Check | Result | Detail |", "|---|---|---|");
    for (const c of i.metrics.checks ?? []) L.push(`| ${c.label} | ${c.status} | ${String(c.detail).replace(/\|/g, "/")} |`);
  } else L.push("Not run.");
  L.push("", "## 9. Overall verdict", "", `### ${v.overall}`, "", ...v.overallReasons.map((x) => `- ${x}`), "", "| Dimension | State | Summary |", "|---|---|---|");
  for (const dm of Object.values(v.dimensions)) L.push(`| ${dm.label} | **${dm.state}** | ${dm.summary.replace(/\|/g, "/")} |`);
  if (r.aiSummary) L.push("", "> **AI-generated summary** (assists reading; the evidence below is authoritative):", ...r.aiSummary.split("\n").map((x) => `> ${x}`));
  L.push("", "## 10. Supporting evidence", "", "All findings:", "");
  for (const [m, a] of Object.entries(A)) for (const f of a!.findings) if (f.severity !== "info") L.push(`- **[${f.severity}] ${METHOD_LABELS[m as keyof typeof METHOD_LABELS]} — ${f.title}**: ${f.detail}${f.evidenceRefs.length ? ` _(records: ${f.evidenceRefs.slice(0, 4).map((x) => x.slice(0, 8)).join(", ")})_` : ""}`);
  L.push("", `Raw prompts, responses, headers, usage, timings and error details for all ${art.probes.length} probe records are preserved as evidence for this run.`, "", "_Findings describe measurements, not intent. This report does not conclude that any vendor acted improperly or that a model is definitely quantized._");
  return L.join("\n");
}

/** Optional AI-written summary. It sees only the structured verdict, never decides it. */
export async function aiSummarize(judge: JudgeClient, v: RunVerdict, analyses: Partial<Record<string, MethodAnalysis>>): Promise<string | null> {
  try {
    const compact = { overall: v.overall, reasons: v.overallReasons, dimensions: Object.fromEntries(Object.entries(v.dimensions).map(([k, d]) => [k, { state: d.state, summary: d.summary }])), findings: Object.entries(analyses).flatMap(([m, a]) => a!.findings.filter((f) => f.severity !== "info").map((f) => `${m}: ${f.title} — ${f.detail}`)).slice(0, 12) };
    const r = await judge.complete("You write concise incident summaries (max 5 sentences) for an engineer reviewing an LLM vendor verification run. Use ONLY the provided facts. Never accuse a vendor of fraud or state a model is definitely quantized; describe measurements and uncertainty.", JSON.stringify(compact));
    return r.text.trim() || null;
  } catch { return null; }
}
