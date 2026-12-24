import { describe, expect, it } from "vitest";
import { readableReport } from "../apps/api/src/lib/reportText";

const OLD = [
  "# Verification report — v / m", "",
  "Deployment **production** · generated 2026-12-21T07:33:19.956Z · evidence `beb54b55-8a0b-422b-985d-12ed85cc7a74`", "",
  "## 2. Verification configuration", "",
  "- Suite: `core` v1.0.1 (digest `29b01ea65697`)",
  "- Plan digest: `40b4ddef94d3b372082e171bc06ff79fada11ac23bf510401dd96551eb12e272`",
  "- Config digest: `1473f58982ff5e50644f92d0a26beae3b887aa1a31b380865d6be8de494e0b2c`",
  "- Methods: Benchmark accuracy v1.0.0",
  "- Parameters: temperature 0, seed none, max tokens 1024, samples/item 1",
  "- Evidence digest: `a58570c8519cd2e602e8a3176ff59cf70b5177b89115bac173485d0a6d660a9f`", "",
  "Raw prompts for all 134 probe records are preserved in the evidence artifact (sha256 `a58570c8519cd2e602e8a3176ff59cf70b5177b89115bac173485d0a6d660a9f`).",
].join("\n");

describe("readableReport", () => {
  it("removes digests from older stored reports but keeps the configuration that matters", () => {
    const out = readableReport(OLD);
    expect(out).not.toMatch(/digest|sha256|beb54b55/i);
    expect(out).toContain("- Question set: `core` (v1.0.1)");
    expect(out).toContain("**Benchmark accuracy**: Asks the model a fixed set of test questions");
    expect(out).not.toMatch(/v1\.0\.0/);
    expect(out).toContain("- Settings: temperature 0 (the most repeatable answers), up to 1024 tokens per answer, each question asked once.");
    expect(out).toContain("134 probe records are preserved as evidence for this run.");
  });
});
