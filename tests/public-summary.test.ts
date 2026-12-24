import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildPublicSummary } from "../apps/api/src/lib/publicSummary";

const analysis = {
  benchmark: { metrics: { n: 45, correct: 44, accuracy: { value: 44 / 45 }, categories: { math: { value: 1 }, tool_calling: { value: 0.8 } } }, findings: [{ severity: "info", title: "Subjective items unscored" }] },
  performance: { metrics: { requests: 21, succeeded: 21, availability: 1, ttftMs: { p50: 650.9 }, tokensPerSecond: { p50: 126.5 }, context: [{ retrieved: false }, { retrieved: true }] }, findings: [{ severity: "medium", title: "Context retrieval failures" }] },
  integrity: { metrics: { passed: 9, failed: 1 }, findings: [{ severity: "high", title: "Unchanged since previous snapshot" }, { severity: "high", title: "Unchanged since previous snapshot" }] },
};

describe("buildPublicSummary", () => {
  it("boils a run down to a bottom line, key numbers, topics and main concerns", () => {
    const s = buildPublicSummary("INCONSISTENT", analysis);
    expect(s.status).toMatchObject({ label: "Issues found", tone: "bad" });
    expect(s.status.blurb).toContain("97.8%");
    expect(Object.fromEntries(s.facts.map((f) => [f.label, f.value]))).toMatchObject({ "Test accuracy": "97.8%", "Response time": "0.65 s", "Writing speed": "127 tokens/s", Reliability: "100%", "Matches what is advertised": "9 of 10", "Long-prompt recall": "1 of 2" });
    expect(s.topics).toEqual([{ name: "math", value: 1 }, { name: "tool calling", value: 0.8 }]);
    expect(s.concerns.map((c) => c.title)).toEqual(["Unchanged since previous snapshot", "Context retrieval failures"]); // de-duplicated, worst first, info omitted
  });
  it("maps each verdict to a plain label and tolerates empty analysis", () => {
    expect(buildPublicSummary("CONSISTENT", null).status.label).toBe("Good");
    expect(buildPublicSummary("UNREACHABLE", {}).status.tone).toBe("crit");
    expect(buildPublicSummary("INCONCLUSIVE", {}).status.label).toBe("Tested, not yet compared");
    expect(buildPublicSummary(null, undefined)).toMatchObject({ facts: [], topics: [], concerns: [] });
  });
  it("carries no raw report or evidence fields", () => {
    expect(Object.keys(buildPublicSummary("INCONSISTENT", analysis)).sort()).toEqual(["concerns", "facts", "status", "topics"]);
  });
});
