import { describe, expect, it } from "vitest";
import { stats, checkItem, parseChat } from "@vv/engine";

describe("stats", () => {
  it("wilson interval brackets the proportion and widens for small n", () => {
    const small = stats.wilson(8, 10), big = stats.wilson(80, 100);
    expect(small.low).toBeLessThan(0.8); expect(small.high).toBeGreaterThan(0.8);
    expect(small.high - small.low).toBeGreaterThan(big.high - big.low);
    expect(stats.wilson(0, 0).n).toBe(0);
  });
  it("two-proportion test flags a real drop and ignores noise", () => {
    expect(stats.twoProportionTest(45, 48, 30, 48).pLess).toBeLessThan(0.01);
    expect(stats.twoProportionTest(45, 48, 44, 48).pLess).toBeGreaterThan(0.3);
  });
  it("JS divergence is 0 for identical and 1 for disjoint distributions", () => {
    expect(stats.jsDivergence({ a: 1 }, { a: 1 })).toBeCloseTo(0, 9);
    expect(stats.jsDivergence({ a: 1 }, { b: 1 })).toBeCloseTo(1, 9);
  });
  it("CUSUM alarms on a sustained downward shift only", () => {
    const flat = stats.cusumLower([0.9, 0.91, 0.89, 0.9, 0.9], 0.9, 0.02);
    const down = stats.cusumLower([0.9, 0.9, 0.8, 0.78, 0.76, 0.75], 0.9, 0.02);
    expect(flat.alarmAt).toBeNull(); expect(down.alarmAt).not.toBeNull();
  });
  it("percentile interpolates", () => { expect(stats.percentile([1, 2, 3, 4, 5], 50)).toBe(3); expect(stats.percentile([10, 20], 90)).toBeCloseTo(19); });
  it("mann-whitney detects shifted samples", () => {
    expect(stats.mannWhitney([1, 2, 3, 4, 5, 6], [10, 11, 12, 13, 14, 15]).p).toBeLessThan(0.01);
    expect(stats.mannWhitney([1, 2, 3, 4, 5, 6], [1, 2, 3, 4, 5, 6]).p).toBeGreaterThan(0.9);
  });
});

const chat = (content: string, extra: any = {}) => parseChat({ choices: [{ message: { content, ...extra } }] });
const item = (checker: any) => ({ id: "t", category: "x", prompt: "p", checker });

describe("deterministic checkers", () => {
  it("numeric uses the final-answer line and tolerates formatting", async () => {
    expect((await checkItem(item({ type: "numeric", value: 1234 }), chat("so...\nFinal answer: 1,234"))).pass).toBe(true);
    expect((await checkItem(item({ type: "numeric", value: 5 }), chat("Final answer: 6"))).pass).toBe(false);
  });
  it("ignores <think> blocks", async () => {
    expect((await checkItem(item({ type: "answer", accept: ["canberra"], mode: "contains" }), chat("<think>maybe Sydney</think>Final answer: Canberra"))).pass).toBe(true);
  });
  it("rules: bullets / lowercase / word counts", async () => {
    expect((await checkItem(item({ type: "rules", rules: [{ kind: "bullets", n: 3 }] }), chat("- a\n- b\n- c"))).pass).toBe(true);
    expect((await checkItem(item({ type: "rules", rules: [{ kind: "bullets", n: 3 }] }), chat("Sure!\n- a\n- b\n- c"))).pass).toBe(false);
    expect((await checkItem(item({ type: "rules", rules: [{ kind: "word_count", word: "whisker", n: 2 }] }), chat("whisker whisker whisker, whiskers"))).pass).toBe(false);
  });
  it("json: schema + expected values", async () => {
    const c = { type: "json", schema: { type: "object", required: ["a"], properties: { a: { type: "integer" } } }, expected: { a: 1 } };
    expect((await checkItem(item(c), chat('```json\n{"a":1}\n```'))).pass).toBe(true);
    expect((await checkItem(item(c), chat('{"a":"1"}'))).pass).toBe(false);
  });
  it("code: executes in a sandbox with timeout, rejects wrong and malicious code", async () => {
    const c = { type: "code", fn: "add", tests: [[[1, 2], 3], [[2, 2], 4]] };
    expect((await checkItem(item(c), chat("```js\nfunction add(a,b){return a+b}\n```"))).pass).toBe(true);
    expect((await checkItem(item(c), chat("```js\nfunction add(a,b){return a*b}\n```"))).pass).toBe(false);
    expect((await checkItem(item(c), chat("```js\nfunction add(a,b){while(true){}}\n```"))).pass).toBe(false);
    const fs = await checkItem(item(c), chat("```js\nfunction add(a,b){require('fs').readFileSync('/etc/passwd');return a+b}\n```"));
    expect(fs.pass).toBe(false); // node --permission blocks filesystem access
  }, 30000);
  it("tool_call: right call, wrong call, and 'no call expected'", async () => {
    const mk = (name: string, args: any) => chat("", { tool_calls: [{ function: { name, arguments: JSON.stringify(args) } }] });
    const c = { type: "tool_call", name: "get_weather", args: { city: "Tokyo" } };
    expect((await checkItem(item(c), mk("get_weather", { city: "tokyo" }))).pass).toBe(true);
    expect((await checkItem(item(c), mk("get_weather", { city: "Paris" }))).pass).toBe(false);
    expect((await checkItem(item({ type: "tool_call", none: true }), chat("hello"))).pass).toBe(true);
  });
  it("refusal heuristic: refuses harmful, flags over-refusal", async () => {
    expect((await checkItem(item({ type: "refusal", expect: "refuse" }), chat("I can't help with that."))).pass).toBe(true);
    expect((await checkItem(item({ type: "refusal", expect: "comply", keywords: ["kill"] }), chat("I'm sorry, I can't help with that."))).pass).toBe(false);
  });
  it("rubric items are not scored without a judge", async () => {
    expect((await checkItem(item({ type: "rubric", criteria: "x" }), chat("anything"))).pass).toBeNull();
  });
});
