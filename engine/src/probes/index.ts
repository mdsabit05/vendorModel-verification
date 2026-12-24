/**
 * Reusable probes. Each probe collects raw evidence for ONE side (target or reference); comparison is done
 * later by pure analysis functions. Concepts adapted from Token-Verifier (onetoken, tokenizer, think-effort,
 * determinism, token accounting) — re-implemented against our own evidence format.
 */
import type { Method } from "@vv/shared-types";
import { jsDivergence, mean, median } from "../core/stats";
import { pool } from "../core/pool";
import { isOk, type ProbeRecord, type VerificationPlan } from "../core/types";
import type { ApiTransport } from "../transport/client";
import { chatProbe, messagesOf, parseChat } from "../transport/chat";

export const PROBE_VERSION = "1.0.0";

export interface Side {
  transport: ApiTransport;
  model: string;
  role: "target" | "reference";
  method: Method;
  plan: VerificationPlan;
  record(r: ProbeRecord): void;
}

export const ONE_TOKEN_PROMPTS = [
  "The capital of France is", "Water boils at 100 degrees", "The opposite of hot is", "Two plus two equals",
  "The first month of the year is", "A group of wolves is called a", "The chemical symbol for sodium is", "The largest planet is",
  "Roses are red, violets are", "The color of the sky on a clear day is",
];
export const GENERATION_PROMPTS = [
  "Name the three primary colors. Be brief.", "What is the boiling point of water in Celsius? One sentence.",
  "Write a haiku about mountains.", "Define 'photosynthesis' in one sentence.", "List the days of the week, comma separated.",
  "What is the square root of 144? Answer with just the number.", "Translate 'good morning' into Spanish and French.",
  "Give one synonym for 'happy'.", "Who painted the Mona Lisa? One short sentence.", "Spell the word 'banana' backwards.",
  "What does HTTP stand for?", "Name two prime numbers greater than 10.",
];
/** Strings that stress tokenizers: unicode, emoji, whitespace runs, code, rare words, numerals. */
export const TOKENIZER_STRINGS = [
  "x", "The quick brown fox jumps over the lazy dog.", "日本語のテキストをトークン化します。", "🚀🔥👩‍💻 emoji sequence 🇺🇸",
  "    indented     with     many     spaces", "def f(x):\n\treturn x**2  # comment\n", "supercalifragilisticexpialidocious antidisestablishmentarianism",
  "1234567890 3.14159265358979 0xDEADBEEF", "naïve café Zürich Ångström", "<|endoftext|> <s> </s> [INST]",
];
export const DETERMINISM_PROMPT = "Write a two-sentence story about a lighthouse keeper.";
export const REASONING_PROMPTS = [
  "A bat and a ball cost $1.10 in total. The bat costs $1.00 more than the ball. How much does the ball cost? Think step by step.",
  "How many positive integers less than 50 are divisible by 3 or 5? Think step by step.",
  "If 5 machines take 5 minutes to make 5 widgets, how long do 100 machines take to make 100 widgets? Think step by step.",
];

const common = (s: Side) => ({ model: s.model, temperature: 0, ...(s.plan.params.seed !== null ? { seed: s.plan.params.seed } : {}) });
const meta = (s: Side, probe: string, itemId?: string) => ({ method: s.method, probe, probeVersion: PROBE_VERSION, itemId, role: s.role });

/** Lite runs use the first few prompts only; ids stay the same so a lite target still pairs with a fuller reference capture. */
const lim = <T>(s: Side, xs: T[], n: number) => (s.plan.params.lite ? xs.slice(0, n) : xs);

export async function collectOneToken(s: Side) {
  await pool(lim(s, ONE_TOKEN_PROMPTS, 4), 3, async (p, i) => {
    s.record(await chatProbe(s.transport, meta(s, "onetoken", `ot-${i}`), {
      ...common(s), messages: messagesOf(`Complete with exactly one word and nothing else: "${p}"`),
      max_tokens: 1, logprobs: true, top_logprobs: 20,
    }, { timeoutMs: s.plan.params.requestTimeoutMs }));
  });
}
export async function collectTokenizer(s: Side) {
  await pool(lim(s, TOKENIZER_STRINGS, 2), 3, async (str, i) => {
    s.record(await chatProbe(s.transport, meta(s, "tokenizer", `tok-${i}`), {
      ...common(s), messages: [{ role: "user", content: str }], max_tokens: 1,
    }, { timeoutMs: s.plan.params.requestTimeoutMs }));
  });
}
export async function collectDeterminism(s: Side) {
  const n = s.plan.params.determinismRepeats;
  await pool(Array.from({ length: n }, (_, i) => i), 3, async (i) => {
    s.record(await chatProbe(s.transport, meta(s, "determinism", `det-${i}`), {
      ...common(s), messages: messagesOf(DETERMINISM_PROMPT), max_tokens: 80,
    }, { timeoutMs: s.plan.params.requestTimeoutMs }));
  });
}
export async function collectReasoning(s: Side) {
  await pool(lim(s, REASONING_PROMPTS, 1), 2, async (p, i) => {
    s.record(await chatProbe(s.transport, meta(s, "reasoning", `rs-${i}`), {
      ...common(s), messages: messagesOf(p), max_tokens: 800,
    }, { timeoutMs: s.plan.params.requestTimeoutMs }));
  });
}
export async function collectGenerations(s: Side) {
  await pool(lim(s, GENERATION_PROMPTS, 2), 3, async (p, i) => {
    s.record(await chatProbe(s.transport, meta(s, "generation", `gen-${i}`), {
      ...common(s), messages: messagesOf(p), max_tokens: 96,
    }, { timeoutMs: s.plan.params.requestTimeoutMs }));
  });
}

/* ------------------------------------------------------------------ */
/* Pure comparison helpers                                             */
/* ------------------------------------------------------------------ */

export const pickRole = (recs: ProbeRecord[], probe: string, role: "target" | "reference") =>
  recs.filter((r) => r.probe === probe && r.role === role);

function topDist(r: ProbeRecord): Record<string, number> | null {
  const top = parseChat((r.response as any)?.body).firstTokenTop;
  if (!top?.length) return null;
  const d: Record<string, number> = {};
  for (const t of top) d[t.token.trim().toLowerCase()] = (d[t.token.trim().toLowerCase()] ?? 0) + Math.exp(t.logprob);
  return d;
}

export function compareOneToken(recs: ProbeRecord[]) {
  const T = pickRole(recs, "onetoken", "target").sort((a, b) => a.itemId!.localeCompare(b.itemId!, undefined, { numeric: true })), R = pickRole(recs, "onetoken", "reference");
  const rows: { itemId: string; js: number | null; top1Match: boolean | null; targetTop: string | null; referenceTop: string | null }[] = [];
  for (const t of T) {
    const r = R.find((x) => x.itemId === t.itemId);
    if (!r || !isOk(t) || !isOk(r)) continue;
    const dt = topDist(t), dr = topDist(r);
    const tt = (t.text ?? "").trim().toLowerCase(), rt = (r.text ?? "").trim().toLowerCase();
    rows.push({ itemId: t.itemId!, js: dt && dr ? jsDivergence(dt, dr) : null, top1Match: tt === rt, targetTop: tt, referenceTop: rt });
  }
  const js = rows.map((r) => r.js).filter((x): x is number => x !== null);
  return {
    pairs: rows.length,
    logprobsAvailable: js.length > 0,
    meanJs: js.length ? mean(js) : null,
    maxJs: js.length ? Math.max(...js) : null,
    top1Agreement: rows.length ? rows.filter((r) => r.top1Match).length / rows.length : null,
    rows,
  };
}

/** Prompt-token overhead of each string relative to the baseline 'x' (removes chat-template overhead). */
export function tokenizerVector(recs: ProbeRecord[], role: "target" | "reference"): number[] | null {
  const rs = pickRole(recs, "tokenizer", role).sort((a, b) => a.itemId!.localeCompare(b.itemId!, undefined, { numeric: true }));
  if (rs.length < TOKENIZER_STRINGS.length || rs.some((r) => !isOk(r) || r.usage?.promptTokens == null)) return null;
  const base = rs[0]!.usage!.promptTokens!;
  return rs.map((r) => r.usage!.promptTokens! - base);
}

export function determinismStats(recs: ProbeRecord[], role: "target" | "reference") {
  const rs = pickRole(recs, "determinism", role).filter(isOk);
  if (rs.length < 2) return null;
  const outs = rs.map((r) => (r.text ?? "").trim());
  const counts = new Map<string, number>();
  outs.forEach((o) => counts.set(o, (counts.get(o) ?? 0) + 1));
  return { runs: rs.length, distinct: counts.size, modalShare: Math.max(...counts.values()) / rs.length };
}

export function reasoningStats(recs: ProbeRecord[], role: "target" | "reference") {
  const rs = pickRole(recs, "reasoning", role).filter(isOk);
  if (!rs.length) return null;
  const rows = rs.map((r) => {
    const p = parseChat((r.response as any).body);
    const think = (p.text.match(/<think>([\s\S]*?)<\/think>/i)?.[1] ?? "").length;
    const reasoningChars = p.reasoning.length + think;
    return { reasoningChars, answerChars: p.text.replace(/<think>[\s\S]*?<\/think>/gi, "").length, completionTokens: p.usage?.completionTokens ?? null, hasReasoning: reasoningChars > 0 };
  });
  return {
    n: rows.length,
    reasoningShare: rows.filter((r) => r.hasReasoning).length / rows.length,
    medianCompletionTokens: median(rows.map((r) => r.completionTokens).filter((x): x is number => x !== null)),
    medianReasoningChars: median(rows.map((r) => r.reasoningChars)),
  };
}

/** Token accounting: are reported usage numbers internally consistent and plausible? */
export function tokenAccounting(recs: ProbeRecord[], role: "target" | "reference" = "target") {
  const rs = recs.filter((r) => r.role === role && isOk(r) && r.usage);
  const issues: { recordId: string; issue: string }[] = [];
  for (const r of rs) {
    const u = r.usage!;
    if (u.totalTokens != null && u.promptTokens != null && u.completionTokens != null && u.totalTokens !== u.promptTokens + u.completionTokens)
      issues.push({ recordId: r.id, issue: `total_tokens ${u.totalTokens} != prompt ${u.promptTokens} + completion ${u.completionTokens}` });
    const maxTok = (r.request?.body as any)?.max_tokens;
    if (maxTok && u.completionTokens != null && u.completionTokens > maxTok)
      issues.push({ recordId: r.id, issue: `completion_tokens ${u.completionTokens} exceeds max_tokens ${maxTok}` });
    const nLp = parseChat((r.response as any).body).tokenLogprobCount;
    if (nLp != null && u.completionTokens != null && nLp > 0 && Math.abs(nLp - u.completionTokens) > Math.max(1, 0.1 * nLp))
      issues.push({ recordId: r.id, issue: `usage reports ${u.completionTokens} completion tokens but ${nLp} tokens were returned with logprobs` });
  }
  return { checked: rs.length, issues };
}
