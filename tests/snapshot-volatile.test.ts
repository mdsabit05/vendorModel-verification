import { describe, expect, it } from "vitest";
import { digestOf } from "../engine/src/core/canonical";
import { stableCatalogue } from "../engine/src/verifiers/integrity/index";

describe("stableCatalogue", () => {
  it("ignores leaderboard churn but still detects real catalogue changes", () => {
    const base = { id: "m", pricing: { prompt: "1" }, benchmarks: { design_arena: [{ elo: 1362, rank: 12 }] }, created: 1 };
    const churned = { ...base, benchmarks: { design_arena: [{ elo: 1325, rank: 4 }] }, created: 2 };
    expect(digestOf(stableCatalogue(churned))).toBe(digestOf(stableCatalogue(base)));
    expect(digestOf(stableCatalogue({ ...base, pricing: { prompt: "2" } }))).not.toBe(digestOf(stableCatalogue(base)));
  });
});
