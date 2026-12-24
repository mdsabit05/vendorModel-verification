import type { EvidenceClass, Finding, Method } from "@vv/shared-types";
import type { ProbeRecord, VerificationPlan } from "@vv/validators";
import type { ApiTransport } from "../transport/client";

export type { ProbeRecord, VerificationPlan };

/** Item in a versioned test suite. The checker spec is copied into each ProbeRecord (self-contained evidence). */
export interface SuiteItem {
  id: string;
  category: string;
  prompt: string;
  system?: string;
  maxTokens?: number;
  tools?: unknown[];
  responseFormat?: "json_object";
  checker: Record<string, any> & { type: string };
}
export interface Suite {
  key: string;
  version: string;
  title: string;
  digest: string;
  probeVersions: Record<string, string>;
  items: SuiteItem[];
}

export interface Endpoint {
  transport: ApiTransport;
  model: string;
  label: string;
}

export interface JudgeClient {
  model: string;
  /** Returns raw text from the judge model. Called with temperature 0. */
  complete(system: string, user: string): Promise<{ text: string; request: unknown; response: unknown }>;
}
export interface Embedder {
  model: string;
  embed(texts: string[]): Promise<number[][]>;
}

export interface HistoryPoint {
  runId: string;
  at: string;
  metrics: Record<string, number>;
  fingerprints: Record<string, string>;
  configDigest: string | null;
}
export interface HistoryInput {
  baselineRunId: string | null;
  baseline: HistoryPoint | null;
  series: HistoryPoint[]; // oldest -> newest, excluding the current run
  previousSnapshot: { digest: string; data: Record<string, unknown> } | null;
}

export interface CollectCtx {
  plan: VerificationPlan;
  suite: Suite;
  target: Endpoint;
  reference: Endpoint | null;
  /** Approved reference snapshot records (role=reference), used when no live reference endpoint exists. */
  referenceSnapshot: ProbeRecord[] | null;
  judge: JudgeClient | null;
  embedder: Embedder | null;
  history: HistoryInput;
  deployment: {
    weightsUrl: string | null;
    runtimeConfigUrl: string | null;
    declaredArtifactHashes: Record<string, string> | null;
    pricing: { inputPerMTok: number; outputPerMTok: number } | null;
    referenceRepo: string | null;
    referenceRevision: string | null;
  };
  records: ProbeRecord[];
  record(r: ProbeRecord): void;
  progress(msg: string): void;
  signal?: AbortSignal;
}

export interface MethodAnalysis {
  method: Method;
  version: string;
  status: "ok" | "insufficient" | "unreachable" | "skipped";
  summary: string;
  metrics: Record<string, any>;
  findings: Finding[];
  evidenceClass?: EvidenceClass;
  /** Method-specific fingerprints used by drift detection / alerting. */
  fingerprints?: Record<string, string>;
}

export interface Verifier {
  method: Method;
  version: string;
  collect(ctx: CollectCtx): Promise<void>;
  /** Pure function of recorded evidence. Never touches the network. */
  analyze(records: ProbeRecord[], plan: VerificationPlan): Promise<MethodAnalysis> | MethodAnalysis;
}

export const byMethod = (records: ProbeRecord[], m: Method) => records.filter((r) => r.method === m);
export const isOk = (r: ProbeRecord) => !r.error && !!r.response && r.response.status >= 200 && r.response.status < 300;
