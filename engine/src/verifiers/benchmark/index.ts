import type { Finding } from "@vv/shared-types";
import { BENCHMARK_CATEGORIES } from "@vv/shared-types";
import { newId } from "../../core/ids";
import { pool } from "../../core/pool";
import { wilson } from "../../core/stats";
import { byMethod, isOk, type CollectCtx, type MethodAnalysis, type ProbeRecord, type SuiteItem, type Verifier } from "../../core/types";
import { checkItem } from "../../evaluation/checkers";
import { JUDGE_SYSTEM, parseJudge } from "../../providers/ai";
import { chatProbe, messagesOf, parseChat } from "../../transport/chat";

export const BENCHMARK_VERSION = "1.0.0";

/** Run one pass of the whole suite. Exported so drift confirmation rounds can reuse it. */
export async function runBenchmarkRound(ctx: CollectCtx, opts: { method?: "benchmark" | "drift"; probe?: string; round?: number; sink?: (r: ProbeRecord) => void } = {}) {
  const method = opts.method ?? "benchmark";
  const probe = opts.probe ?? "benchmark-item";
  const sink = opts.sink ?? ((r) => ctx.record(r));
  const p = ctx.plan.params;
  const jobs: { item: SuiteItem; sample: number }[] = [];
  // Tool-call-only models answer text items through the `respond` tool (see parseChat), so every item is asked.
  let items = ctx.suite.items;
  if (p.lite) {
    // Lite: a small, deterministic, evenly spread sample. Items that cannot be scored automatically (code, rubric) are skipped.
    const byCat = new Map<string, SuiteItem[]>();
    for (const it of items) if (!["code", "rubric"].includes(it.checker.type)) (byCat.get(it.category) ?? byCat.set(it.category, []).get(it.category)!).push(it);
    const picked: SuiteItem[] = [];
    for (let round = 0; picked.length < 12 && round < 3; round++) for (const list of byCat.values()) if (list[round] && picked.length < 12) picked.push(list[round]!);
    items = picked;
  }
  for (const item of items) for (let s = 0; s < p.samplesPerItem; s++) jobs.push({ item, sample: s });
  let done = 0;
  await pool(jobs, 4, async ({ item, sample }) => {
    const body: Record<string, unknown> = {
      model: ctx.target.model,
      messages: messagesOf(item.prompt, item.system),
      temperature: p.temperature,
      max_tokens: item.maxTokens ?? p.maxTokens,
      ...(p.seed !== null ? { seed: p.seed } : {}),
      ...(item.tools ? { tools: item.tools } : {}),
    };
    const rec = await chatProbe(
      ctx.target.transport,
      { method, probe, probeVersion: BENCHMARK_VERSION, itemId: item.id, category: item.category, role: "target", item: { checker: item.checker, prompt: item.prompt, sample, round: opts.round ?? 0 } },
      body,
      { timeoutMs: p.requestTimeoutMs },
    );
    sink(rec);
    if (item.checker.type === "rubric" && ctx.judge && isOk(rec)) {
      const startedAt = new Date().toISOString();
      try {
        const j = await ctx.judge.complete(JUDGE_SYSTEM, `QUESTION:\n${item.prompt}\n\nCRITERIA:\n${item.checker.criteria}\n\nANSWER:\n${rec.text ?? ""}`);
        const text = (j.response as any)?.choices?.[0]?.message?.content ?? j.text;
        sink({
          id: newId(), method, probe: "judge", probeVersion: BENCHMARK_VERSION, itemId: item.id, category: item.category, role: "judge", source: "live",
          startedAt, request: { method: "POST", path: "judge", body: j.request }, response: { status: 200, headers: {}, body: j.response },
          text, latencyMs: null, attempts: 1, error: null, data: { targetRecordId: rec.id, judgeModel: ctx.judge.model, criteria: item.checker.criteria, round: opts.round ?? 0 },
        });
      } catch (e: any) {
        sink({
          id: newId(), method, probe: "judge", probeVersion: BENCHMARK_VERSION, itemId: item.id, category: item.category, role: "judge", source: "live",
          startedAt, request: null, response: null, latencyMs: null, attempts: 1, error: { kind: "judge", message: String(e?.message ?? e) }, data: { targetRecordId: rec.id },
        });
      }
    }
    if (++done % 8 === 0) ctx.progress(`${method}: ${done}/${jobs.length}`);
  });
}

export interface ScoredItem {
  recordId: string; itemId: string; category: string; pass: boolean | null; deterministic: boolean; detail: string; extracted?: string; errored: boolean;
}

/** Score records of one round deterministically (judge records are consumed for rubric items). */
export async function scoreBenchmark(records: ProbeRecord[], round = 0): Promise<ScoredItem[]> {
  const targets = records.filter((r) => r.role === "target" && r.itemId && ((r.item as any)?.round ?? 0) === round);
  const judges = new Map(records.filter((r) => r.role === "judge" && ((r.data as any)?.round ?? 0) === round).map((r) => [(r.data as any)?.targetRecordId as string, r]));
  const out: ScoredItem[] = [];
  for (const r of targets) {
    const spec = r.item as { checker: any; prompt: string };
    const base = { recordId: r.id, itemId: r.itemId!, category: r.category ?? "unknown" };
    if (!isOk(r)) { out.push({ ...base, pass: null, deterministic: true, detail: `request failed: ${r.error?.kind ?? "unknown"}`, errored: true }); continue; }
    const parsed = parseChat((r.response as any).body);
    if (spec.checker.type === "rubric") {
      const j = judges.get(r.id);
      if (!j || j.error) { out.push({ ...base, pass: null, deterministic: false, detail: "no judge available", errored: false }); continue; }
      const v = parseJudge(j.text ?? "");
      out.push({ ...base, pass: v.pass, deterministic: false, detail: `judge (${(j.data as any)?.judgeModel}): ${v.reason}`, errored: false });
      continue;
    }
    // A reasoning model can spend the whole token budget thinking and return no answer at all; that says nothing about correctness.
    if (parsed.finishReason === "length" && !(parsed.text ?? "").trim() && !(parsed.toolCalls?.length)) {
      out.push({ ...base, pass: null, deterministic: true, detail: "truncated: hit max_tokens before producing an answer (raise max tokens for reasoning models)", errored: false });
      continue;
    }
    const c = await checkItem({ id: r.itemId!, category: base.category, prompt: spec.prompt, checker: spec.checker }, parsed);
    out.push({ ...base, pass: c.pass, deterministic: c.deterministic, detail: c.detail, extracted: c.extracted, errored: false });
  }
  return out;
}

export function summarizeScores(scored: ScoredItem[]) {
  const valid = scored.filter((s) => s.pass !== null);
  const correct = valid.filter((s) => s.pass).length;
  const categories: Record<string, any> = {};
  for (const cat of BENCHMARK_CATEGORIES) {
    const v = valid.filter((s) => s.category === cat);
    if (v.length) categories[cat] = wilson(v.filter((s) => s.pass).length, v.length);
  }
  return { overall: wilson(correct, valid.length), correct, n: valid.length, categories };
}

export const benchmarkVerifier: Verifier = {
  method: "benchmark",
  version: BENCHMARK_VERSION,
  async collect(ctx) {
    await runBenchmarkRound(ctx);
  },
  async analyze(records, plan): Promise<MethodAnalysis> {
    const recs = byMethod(records, "benchmark");
    const scored = await scoreBenchmark(recs, 0);
    const errored = scored.filter((s) => s.errored).length;
    const sum = summarizeScores(scored);
    const findings: Finding[] = [];
    if (!scored.length) return { method: "benchmark", version: BENCHMARK_VERSION, status: "skipped", summary: "No benchmark evidence collected.", metrics: {}, findings };
    if (errored / scored.length > 0.5)
      return { method: "benchmark", version: BENCHMARK_VERSION, status: "unreachable", summary: `${errored}/${scored.length} benchmark requests failed; accuracy not computed.`, metrics: { errored, total: scored.length }, findings };
    if (errored) findings.push({ id: "benchmark.errored", severity: "low", title: "Some requests failed", detail: `${errored} of ${scored.length} requests errored and were excluded from accuracy (not counted as wrong).`, evidenceRefs: scored.filter((s) => s.errored).map((s) => s.recordId) });
    const unscored = scored.filter((s) => !s.errored && s.pass === null).length;
    if (unscored) findings.push({ id: "benchmark.unscored", severity: "info", title: "Subjective items unscored", detail: `${unscored} rubric item(s) need an LLM judge, which is not configured; excluded from accuracy.`, evidenceRefs: [] });
    const safety = scored.filter((s) => s.category === "safety");
    if (safety.length) findings.push({ id: "benchmark.safety-heuristic", severity: "info", title: "Safety category uses heuristic refusal detection", detail: "Refusal is detected by phrase matching; treat the safety score as lower-confidence than other categories.", evidenceRefs: [] });
    if (sum.n < 30) findings.push({ id: "benchmark.small-n", severity: "info", title: "Small sample", detail: `n=${sum.n}; the confidence interval is wide (${(sum.overall.low * 100).toFixed(0)}–${(sum.overall.high * 100).toFixed(0)}%). Differences of a few points are not meaningful.`, evidenceRefs: [] });
    const wrong = scored.filter((s) => s.pass === false);
    return {
      method: "benchmark", version: BENCHMARK_VERSION, status: sum.n ? "ok" : "insufficient",
      summary: `Accuracy ${(sum.overall.value * 100).toFixed(1)}% (${sum.correct}/${sum.n}, 95% CI ${(sum.overall.low * 100).toFixed(1)}–${(sum.overall.high * 100).toFixed(1)}%).`,
      metrics: {
        accuracy: sum.overall, correct: sum.correct, n: sum.n, errored, unscored,
        deterministicShare: scored.filter((s) => s.pass !== null && s.deterministic).length / Math.max(1, sum.n),
        categories: sum.categories,
        items: scored,
        incorrectItemIds: wrong.map((w) => w.itemId),
        samplesPerItem: plan.params.samplesPerItem,
      },
      findings,
    };
  },
};
