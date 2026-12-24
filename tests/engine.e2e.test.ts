import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  TUNING, captureReferenceSnapshot, compareArtifacts, loadSuite, readArtifact, runVerification, verifyArtifact,
  type HistoryInput, type RunVerificationInput,
} from "@vv/engine";
import { startMockVendor, defaultState } from "../scripts/mock-vendor";

const bench = resolve(__dirname, "../benchmarks");
const suite = loadSuite(bench, "core");
let storage: string, vendor: Awaited<ReturnType<typeof startMockVendor>>, reference: Awaited<ReturnType<typeof startMockVendor>>;
const emptyHistory: HistoryInput = { baselineRunId: null, baseline: null, series: [], previousSnapshot: null };

const base = (over: Partial<RunVerificationInput> = {}): RunVerificationInput => ({
  suite, storageDir: storage, history: emptyHistory,
  params: { performanceRequests: 4, performanceConcurrency: 2, contextProbeTokens: [500], determinismRepeats: 3, confirmationRounds: 2, integrityContextTokenCap: 4000 },
  target: { baseUrl: vendor.url + "/v1", apiKey: "k", model: "mock-llama-70b", claimedRevision: null, claimedPrecision: "BF16", claimedQuantMethod: null, declaredContextWindow: 2000, weightsUrl: null, runtimeConfigUrl: vendor.url + "/runtime", declaredArtifactHashes: null, pricing: { inputPerMTok: 1, outputPerMTok: 2 } },
  reference: { kind: "endpoint", baseUrl: reference.url + "/v1", apiKey: "k", model: "mock-llama-70b", repo: null, revision: null },
  ...over,
});
const toHistory = (r: Awaited<ReturnType<typeof runVerification>>, id = "run-1"): HistoryInput => ({
  baselineRunId: id,
  baseline: { runId: id, at: new Date().toISOString(), metrics: r.tracked.metrics, fingerprints: r.tracked.fingerprints, configDigest: r.artifact.configDigest },
  series: [{ runId: id, at: new Date().toISOString(), metrics: r.tracked.metrics, fingerprints: r.tracked.fingerprints, configDigest: r.artifact.configDigest }],
  previousSnapshot: r.snapshot,
});

beforeAll(async () => {
  storage = mkdtempSync(join(tmpdir(), "vv-test-"));
  vendor = await startMockVendor(0, { ...defaultState(), contextLen: 2000 });
  reference = await startMockVendor(0, defaultState());
  TUNING.preflightDelayMs = 50;
});
afterAll(() => { vendor.server.close(); reference.server.close(); });

describe("verification engine against a mock vendor", () => {
  let baselineRun: Awaited<ReturnType<typeof runVerification>>;

  it("produces a healthy, self-verifying evidence artifact", async () => {
    baselineRun = await runVerification(base());
    const a = baselineRun.analyses;
    expect(a.benchmark!.metrics.accuracy.value).toBeGreaterThan(0.95);
    expect(a.benchmark!.metrics.n).toBeGreaterThanOrEqual(46); // 2 rubric items unscored without a judge
    expect(a.benchmark!.metrics.unscored).toBe(2);
    expect(a.performance!.metrics.availability).toBe(1);
    expect(a.performance!.metrics.contextAccuracy).toBe(1);
    expect(a.performance!.metrics.cost.totalUsd).toBeGreaterThan(0);
    expect(a.similarity!.metrics.exact.exactMatch).toBe(1);
    expect(a.similarity!.metrics.oneToken.meanJs).toBeCloseTo(0, 6);
    expect(a.similarity!.metrics.tokenizer.mismatches).toBe(0);
    expect(a.integrity!.metrics.failed).toBe(0);
    expect(a.integrity!.metrics.apiSurface.logprobs).toBe("honored");
    expect(a.integrity!.metrics.apiSurface.stop).toBe("honored");
    // no baseline yet → honest INCONCLUSIVE, never a made-up CONSISTENT
    expect(baselineRun.verdict.overall).toBe("INCONCLUSIVE");
    expect(baselineRun.verdict.dimensions.serviceHealth.state).toBe("HEALTHY");
    const loaded = readArtifact(storage, baselineRun.stored.path);
    expect(loaded.valid).toBe(true);
    expect(baselineRun.reportMarkdown).toContain("## 10. Supporting evidence");
  }, 120000);

  it("never claims VERIFIED quantization from black-box evidence", () => {
    const q = baselineRun.analyses.quantization!;
    expect(q.evidenceClass).toBe("VENDOR_DECLARED");
    expect(q.evidenceClass).not.toBe("VERIFIED");
  });

  it("detects tampering with stored evidence", () => {
    const raw = JSON.parse(readFileSync(join(storage, baselineRun.stored.path), "utf8"));
    expect(verifyArtifact(raw).valid).toBe(true);
    raw.probes[0].text = "tampered";
    const r = verifyArtifact(raw);
    expect(r.valid).toBe(false);
    expect(r.problems.join()).toMatch(/modified/);
  });

  it("compares against baseline offline and stays CONSISTENT when nothing changed", async () => {
    const again = await runVerification(base({ history: toHistory(baselineRun), baselineArtifact: baselineRun.artifact }));
    expect(again.analyses.drift!.metrics.state).toBe("NORMAL");
    expect(again.verdict.overall).toBe("CONSISTENT");
    expect(again.comparison!.compatible).toBe(true);
    expect(again.alerts).toEqual([]);
    // offline: re-load both artifacts from disk and compare without any live endpoint
    const a = readArtifact(storage, baselineRun.stored.path).artifact!, b = readArtifact(storage, again.stored.path).artifact!;
    vendor.server.close();
    const cmp = await compareArtifacts(a, b);
    expect(cmp.compatible).toBe(true);
    vendor = await startMockVendor(Number(new URL(vendor.url).port), vendor.state);
  }, 120000);

  it("confirms real degradation (after confirmation rounds) and raises alerts", async () => {
    vendor.state.quality = 0.5;
    const bad = await runVerification(base({ history: toHistory(baselineRun), baselineArtifact: baselineRun.artifact }));
    expect(bad.analyses.benchmark!.metrics.accuracy.value).toBeLessThan(0.75);
    expect(bad.analyses.drift!.metrics.state).toBe("CONFIRMED_DEGRADATION");
    expect(bad.analyses.drift!.metrics.dimensions.quality.confirmations.length).toBe(2);
    expect(bad.verdict.overall).toBe("DEGRADED");
    const alert = bad.alerts.find((x) => x.type === "quality_degradation")!;
    expect(alert.severity).toBe("critical");
    expect(alert.evidence.length).toBeGreaterThan(0);
    expect(bad.comparison!.changes.some((c) => c.kind === "accuracy_drop")).toBe(true);
    vendor.state.quality = 1;
  }, 180000);

  it("does not confirm a one-off dip that is not reproduced", async () => {
    // initial round is degraded, but confirmations (served after quality is restored) are not
    vendor.state.quality = 0.5;
    let calls = 0;
    const orig = vendor.state;
    Object.defineProperty(orig, "quality", { configurable: true, get() { return calls++ < 60 ? 0.5 : 1; }, set(v) { Object.defineProperty(orig, "quality", { value: v, writable: true, configurable: true, enumerable: true }); } });
    const r = await runVerification(base({ history: toHistory(baselineRun), baselineArtifact: baselineRun.artifact }));
    Object.defineProperty(orig, "quality", { value: 1, writable: true, configurable: true, enumerable: true });
    expect(["NORMAL", "POTENTIAL_DEGRADATION"]).toContain(r.analyses.drift!.metrics.state);
    expect(r.verdict.overall).not.toBe("DEGRADED");
    expect(r.alerts.some((a) => a.type === "quality_degradation")).toBe(false);
  }, 180000);

  it("flags configuration & quantization-disclosure changes", async () => {
    vendor.state.model = "mock-llama-70b"; vendor.state.quantization = "awq"; vendor.state.contextLen = 4096;
    const r = await runVerification(base({ history: toHistory(baselineRun), baselineArtifact: baselineRun.artifact, target: { ...base().target, claimedPrecision: "BF16" } }));
    const types = r.alerts.map((a) => a.type);
    expect(types).toContain("configuration_change");
    // catalogue says awq while the vendor claims BF16 → contradiction → INCONSISTENT, not a claim of INT4
    expect(r.analyses.quantization!.metrics.contradictions.length).toBeGreaterThan(0);
    expect(r.verdict.overall).toBe("INCONSISTENT");
    expect(r.analyses.quantization!.evidenceClass).not.toBe("VERIFIED");
    vendor.state.quantization = null; vendor.state.contextLen = 2000;
  }, 180000);

  it("detects tokenizer and token-distribution drift against the reference", async () => {
    vendor.state.tokenizerShift = 2; vendor.state.logprobNoise = 0.4;
    const r = await runVerification(base());
    expect(r.analyses.similarity!.metrics.tokenizer.mismatches).toBeGreaterThan(0);
    expect(r.analyses.similarity!.metrics.oneToken.meanJs).toBeGreaterThan(0.05);
    expect(r.analyses.quantization!.evidenceClass).toBe("BEHAVIORALLY_SUSPECTED"); // claims BF16 but diverges
    expect(r.analyses.quantization!.metrics.rationale.join(" ")).toMatch(/does not identify a specific precision/);
    vendor.state.tokenizerShift = 0; vendor.state.logprobNoise = 0;
  }, 180000);

  it("works from a reference snapshot with no live reference endpoint", async () => {
    const snap = await captureReferenceSnapshot({ baseUrl: reference.url + "/v1", apiKey: "k", model: "mock-llama-70b", suite, plan: { determinismRepeats: 3 } });
    expect(snap.failed).toBe(0);
    const r = await runVerification(base({ methods: ["similarity", "quantization"], reference: { kind: "snapshot", records: snap.records, digest: snap.digest, repo: null, revision: null, model: "mock-llama-70b" } }));
    expect(r.analyses.similarity!.metrics.referenceSource).toBe("snapshot");
    expect(r.analyses.similarity!.metrics.exact.exactMatch).toBe(1);
  }, 120000);

  it("refuses to compare incompatible experiments instead of producing a misleading delta", async () => {
    const a = baselineRun.artifact;
    const b = JSON.parse(JSON.stringify(a));
    b.plan.suiteVersion = "9.9.9"; b.plan.params.temperature = 0.7; b.plan.target.claimedRevision = "abc1234";
    const cmp = await compareArtifacts(a, b);
    expect(cmp.compatible).toBe(false);
    expect(cmp.issues.map((i) => i.check)).toEqual(expect.arrayContaining(["suite-version", "param-temperature", "model-revision"]));
    expect(cmp.comparableMethods).not.toContain("benchmark");
    expect(cmp.deltas.benchmark).toBeUndefined();
  });

  it("reports UNREACHABLE when the endpoint is down, after preflight retries", async () => {
    vendor.state.down = true;
    const r = await runVerification(base());
    expect(r.verdict.overall).toBe("UNREACHABLE");
    expect(r.alerts[0]!.type).toBe("endpoint_unavailable");
    expect(vendor.requests.length).toBeGreaterThan(0);
    vendor.state.down = false;
  }, 60000);
});
