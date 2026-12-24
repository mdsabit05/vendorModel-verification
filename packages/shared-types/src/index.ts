/**
 * Shared enums & DTO types. No runtime dependencies so every package (engine, api, web) can import it.
 */

export const METHODS = ["benchmark", "quantization", "similarity", "performance", "drift", "integrity"] as const;
export type Method = (typeof METHODS)[number];

export const METHOD_LABELS: Record<Method, string> = {
  benchmark: "Benchmark accuracy",
  quantization: "Quantization evidence",
  similarity: "Reference similarity",
  performance: "Inference performance",
  drift: "Drift detection",
  integrity: "Deployment integrity",
};

/** One plain-language sentence per method, for people reading a report (not for engineers). */
export const METHOD_DESCRIPTIONS: Record<Method, string> = {
  benchmark: "Asks the model a fixed set of test questions (math, logic, coding, safety, instructions and more) and scores the answers.",
  integrity: "Checks that the vendor serves the model it advertises: model id, catalogue listing, supported settings and context limits.",
  quantization: "Looks for signs that the model runs at lower numeric precision (a compressed version) than the vendor declares.",
  similarity: "Compares the model's outputs with a trusted reference deployment of the same model, when one is configured.",
  performance: "Measures speed, reliability under load, and whether the model can find facts in long prompts.",
  drift: "Compares this run with earlier runs to spot changes in quality or behaviour over time.",
};

export interface ConfigSummaryInput { suiteKey: string; suiteVersion: string; methods: Method[]; temperature: number; seed: number | null; maxTokens: number; samplesPerItem: number }

/** The "Verification configuration" section of a report, in plain language. Shared so older stored reports can be shown the same way. */
export function describeConfig(c: ConfigSummaryInput): string[] {
  const order = Object.keys(METHOD_LABELS) as Method[];
  const methods = order.filter((m) => c.methods.includes(m));
  const temp = c.temperature === 0 ? "temperature 0 (the most repeatable answers)" : `temperature ${c.temperature}`;
  const seed = c.seed === null || c.seed === undefined ? "" : `, seed ${c.seed}`;
  const times = c.samplesPerItem === 1 ? "each question asked once" : `each question asked ${c.samplesPerItem} times`;
  return [
    `- Question set: \`${c.suiteKey}\` (v${c.suiteVersion})`,
    "- Checks performed:",
    ...methods.map((m) => `  - **${METHOD_LABELS[m]}**: ${METHOD_DESCRIPTIONS[m]}`),
    `- Settings: ${temp}${seed}, up to ${c.maxTokens} tokens per answer, ${times}.`,
  ];
}

export const BENCHMARK_CATEGORIES = [
  "math",
  "coding",
  "logic",
  "knowledge",
  "instruction",
  "structured",
  "safety",
  "tool_calling",
] as const;
export type BenchmarkCategory = (typeof BENCHMARK_CATEGORIES)[number];

/** How strongly a claim about the deployment is supported. Black-box output can never reach VERIFIED. */
export const EVIDENCE_CLASSES = ["VERIFIED", "VENDOR_DECLARED", "BEHAVIORALLY_SUSPECTED", "UNKNOWN"] as const;
export type EvidenceClass = (typeof EVIDENCE_CLASSES)[number];

export const VERDICTS = ["CONSISTENT", "DEGRADED", "INCONSISTENT", "INCONCLUSIVE", "UNREACHABLE"] as const;
export type Verdict = (typeof VERDICTS)[number];

export const DRIFT_STATES = [
  "NORMAL",
  "POTENTIAL_DEGRADATION",
  "CONFIRMED_DEGRADATION",
  "IMPROVEMENT",
  "INCONCLUSIVE",
] as const;
export type DriftState = (typeof DRIFT_STATES)[number];

export const SEVERITIES = ["info", "low", "medium", "high", "critical"] as const;
export type Severity = (typeof SEVERITIES)[number];

export const ALERT_TYPES = [
  "quality_degradation",
  "fingerprint_change",
  "configuration_change",
  "quantization_disclosure_change",
  "performance_deterioration",
  "endpoint_unavailable",
] as const;
export type AlertType = (typeof ALERT_TYPES)[number];

export const PRECISIONS = ["BF16", "FP16", "FP8", "INT8", "INT4", "GPTQ", "AWQ", "GGUF", "UNKNOWN"] as const;
export type Precision = (typeof PRECISIONS)[number];

export const RUN_STATUSES = ["queued", "running", "completed", "failed", "cancelled"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export const RUN_TRIGGERS = ["manual", "scheduled", "confirmation"] as const;
export type RunTrigger = (typeof RUN_TRIGGERS)[number];

/** The four dimensions are deliberately never merged into a single score. */
export interface VerdictDimension {
  label: string;
  state: string; // e.g. CONSISTENT | DEGRADED | HIGH | LOW | VERIFIED ...
  summary: string;
  reasons: string[]; // human readable, each traceable to evidence refs
  evidenceRefs: string[];
}

export interface RunVerdict {
  overall: Verdict;
  overallReasons: string[];
  dimensions: {
    quality: VerdictDimension;
    deploymentConfidence: VerdictDimension;
    quantizationEvidence: VerdictDimension;
    serviceHealth: VerdictDimension;
  };
}

export interface Finding {
  id: string;
  severity: Severity;
  title: string;
  detail: string;
  evidenceRefs: string[];
}

export interface Interval {
  value: number;
  low: number;
  high: number;
  n: number;
}
