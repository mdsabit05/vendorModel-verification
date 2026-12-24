import { z } from "zod";
import {
  ALERT_TYPES,
  EVIDENCE_CLASSES,
  METHODS,
  PRECISIONS,
  SEVERITIES,
} from "@vv/shared-types";

/* ------------------------------------------------------------------ */
/* Evidence artifact (self-contained, comparison works offline)        */
/* ------------------------------------------------------------------ */

export const probeRoleSchema = z.enum(["target", "reference", "judge", "meta"]);

export const probeRecordSchema = z.object({
  id: z.string(),
  method: z.enum(METHODS),
  probe: z.string(),
  probeVersion: z.string(),
  itemId: z.string().optional(),
  category: z.string().optional(),
  role: probeRoleSchema,
  /** Where the record came from: live endpoint, or a stored reference snapshot. */
  source: z.enum(["live", "snapshot"]).default("live"),
  startedAt: z.string(),
  request: z
    .object({
      method: z.string(),
      path: z.string(),
      body: z.unknown().optional(),
    })
    .nullable(),
  response: z
    .object({
      status: z.number(),
      headers: z.record(z.string(), z.string()).default({}),
      body: z.unknown().optional(),
    })
    .nullable(),
  stream: z
    .object({
      ttftMs: z.number().nullable(),
      chunkCount: z.number(),
      /** ms offset of each content chunk from request start (capped) */
      chunkOffsetsMs: z.array(z.number()).default([]),
    })
    .optional(),
  /** Convenience extraction of generated text */
  text: z.string().optional(),
  usage: z
    .object({
      promptTokens: z.number().nullable(),
      completionTokens: z.number().nullable(),
      totalTokens: z.number().nullable(),
    })
    .optional(),
  latencyMs: z.number().nullable(),
  attempts: z.number().default(1),
  error: z.object({ kind: z.string(), message: z.string(), status: z.number().optional() }).nullable().default(null),
  /** Ground truth / checker spec copied from the test suite so analysis is self-contained. */
  item: z.unknown().optional(),
  /** Free-form structured data for meta probes (history, catalogue, safetensors header, ...). */
  data: z.unknown().optional(),
});
export type ProbeRecord = z.infer<typeof probeRecordSchema>;

export const verificationPlanSchema = z.object({
  suiteKey: z.string(),
  suiteVersion: z.string(),
  suiteDigest: z.string(),
  methods: z.array(z.enum(METHODS)).min(1),
  params: z.object({
    temperature: z.number().default(0),
    seed: z.number().int().nullable().default(null),
    maxTokens: z.number().int().default(1024),
    samplesPerItem: z.number().int().min(1).default(1),
    determinismRepeats: z.number().int().min(2).default(5),
    performanceRequests: z.number().int().min(1).default(10),
    performanceConcurrency: z.number().int().min(1).default(4),
    contextProbeTokens: z.array(z.number().int()).default([1000, 4000]),
    integrityContextTokenCap: z.number().int().default(16000),
    confirmationRounds: z.number().int().min(0).default(2),
    hashArtifacts: z.boolean().default(false),
    requestTimeoutMs: z.number().int().default(120000),
    /** Constrained-decoding models that only emit tool calls: attach a tool to every request, score tool items only. */
    toolsOnly: z.boolean().default(false),
    /** Few-request profile for hosts that cap outgoing requests per job (Cloudflare Free: 50). Fewer probes, wider error bars. */
    lite: z.boolean().default(false),
  }),
  probeVersions: z.record(z.string(), z.string()),
  /** Non-secret deployment configuration that defines the experiment. */
  target: z.object({
    baseUrl: z.string(),
    declaredModel: z.string(),
    claimedRevision: z.string().nullable(),
    claimedPrecision: z.string().nullable(),
    claimedQuantMethod: z.string().nullable(),
    declaredContextWindow: z.number().nullable(),
    /** Aggregator provider slug every request was pinned to (absent when not pinned). */
    providerPin: z.string().nullable().optional(),
  }),
  reference: z
    .object({
      kind: z.enum(["endpoint", "snapshot", "none"]),
      model: z.string().nullable(),
      repo: z.string().nullable(),
      revision: z.string().nullable(),
      snapshotDigest: z.string().nullable(),
      providerPin: z.string().nullable().optional(),
    })
    .nullable(),
});
export type VerificationPlan = z.infer<typeof verificationPlanSchema>;

export const evidenceArtifactSchema = z.object({
  schemaVersion: z.literal(1),
  artifactId: z.string(),
  createdAt: z.string(),
  engineVersion: z.string(),
  plan: verificationPlanSchema,
  planDigest: z.string(),
  configDigest: z.string(),
  probes: z.array(probeRecordSchema),
  /** sha256 of the canonical JSON of this object without `artifactDigest`. */
  artifactDigest: z.string(),
});
export type EvidenceArtifact = z.infer<typeof evidenceArtifactSchema>;

/* ------------------------------------------------------------------ */
/* API inputs                                                          */
/* ------------------------------------------------------------------ */

const url = z.string().url();
const nullableStr = z.string().trim().min(1).nullable().optional();

export const vendorInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  website: nullableStr,
  notes: nullableStr,
});

export const modelInputSchema = z.object({
  name: z.string().trim().min(1).max(160),
  family: nullableStr,
  /** Approved reference checkpoint */
  referenceRepo: nullableStr,
  referenceRevision: nullableStr,
  referencePrecision: z.enum(PRECISIONS).nullable().optional(),
  /** Optional live reference endpoint. If absent a stored reference snapshot is used. */
  referenceBaseUrl: url.nullable().optional(),
  referenceApiKey: z.string().min(1).nullable().optional(),
  referenceModelId: nullableStr,
  referenceProviderPin: nullableStr,
  notes: nullableStr,
});

export const deploymentInputSchema = z.object({
  vendorId: z.string().uuid(),
  modelId: z.string().uuid(),
  label: z.string().trim().min(1).max(120),
  baseUrl: url,
  apiKey: z.string().min(1).optional(), // required on create, optional on update
  vendorModelId: z.string().trim().min(1),
  providerPin: nullableStr,
  claimedRevision: nullableStr,
  claimedPrecision: z.enum(PRECISIONS).nullable().optional(),
  claimedQuantMethod: nullableStr,
  declaredContextWindow: z.number().int().positive().nullable().optional(),
  weightsUrl: url.nullable().optional(),
  runtimeConfigUrl: url.nullable().optional(),
  declaredArtifactHashes: z.record(z.string(), z.string()).nullable().optional(),
  pricing: z
    .object({ inputPerMTok: z.number().nonnegative(), outputPerMTok: z.number().nonnegative() })
    .nullable()
    .optional(),
  monitoringIntervalMinutes: z.number().int().min(15).nullable().optional(),
  monitoringEnabled: z.boolean().optional(),
  planParams: z.record(z.string(), z.unknown()).optional(),
  planMethods: z.array(z.enum(METHODS)).min(1).optional(),
});

export const runInputSchema = z.object({
  deploymentId: z.string().uuid(),
  suiteKey: z.string().default("core"),
  methods: z.array(z.enum(METHODS)).min(1).optional(),
  params: z.record(z.string(), z.unknown()).optional(),
});

export const notificationConfigInputSchema = z.object({
  name: z.string().trim().min(1),
  url,
  secret: z.string().min(8).optional(),
  minSeverity: z.enum(SEVERITIES).default("medium"),
  alertTypes: z.array(z.enum(ALERT_TYPES)).default([...ALERT_TYPES]),
  enabled: z.boolean().default(true),
});

export const evidenceClassSchema = z.enum(EVIDENCE_CLASSES);

export type VendorInput = z.infer<typeof vendorInputSchema>;
export type ModelInput = z.infer<typeof modelInputSchema>;
export type DeploymentInput = z.infer<typeof deploymentInputSchema>;
export type RunInput = z.infer<typeof runInputSchema>;
export type NotificationConfigInput = z.infer<typeof notificationConfigInputSchema>;
