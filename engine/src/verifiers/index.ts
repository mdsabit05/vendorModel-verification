import type { Method } from "@vv/shared-types";
import { METHODS } from "@vv/shared-types";
import type { MethodAnalysis, ProbeRecord, VerificationPlan, Verifier } from "../core/types";
import { benchmarkVerifier } from "./benchmark";
import { driftVerifier } from "./drift";
import { integrityVerifier } from "./integrity";
import { performanceVerifier } from "./performance";
import { quantizationVerifier } from "./quantization";
import { similarityVerifier } from "./similarity";

/** Each method is an independent module; the registry is the only place they meet. */
export const VERIFIERS: Record<Method, Verifier> = {
  benchmark: benchmarkVerifier, quantization: quantizationVerifier, similarity: similarityVerifier,
  performance: performanceVerifier, drift: driftVerifier, integrity: integrityVerifier,
};
/** Drift runs last: it reads the other methods' evidence to decide whether confirmation is needed. */
export const EXECUTION_ORDER: Method[] = ["benchmark", "integrity", "quantization", "similarity", "performance", "drift"];
export const PROBE_VERSIONS: Record<Method, string> = Object.fromEntries(METHODS.map((m) => [m, VERIFIERS[m].version])) as Record<Method, string>;

export async function analyzeAll(records: ProbeRecord[], plan: VerificationPlan): Promise<Partial<Record<Method, MethodAnalysis>>> {
  const out: Partial<Record<Method, MethodAnalysis>> = {};
  for (const m of EXECUTION_ORDER) if (plan.methods.includes(m)) out[m] = await VERIFIERS[m].analyze(records, plan);
  return out;
}
export * from "./drift";
