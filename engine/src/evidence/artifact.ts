import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { evidenceArtifactSchema, type EvidenceArtifact, type ProbeRecord, type VerificationPlan } from "@vv/validators";
import type { Method } from "@vv/shared-types";
import { canonicalJson, digestOf, sha256 } from "../core/canonical";
import { ENGINE_VERSION, newId } from "../core/ids";
import type { Suite } from "../core/types";

export interface PlanInput {
  suite: Suite;
  methods: Method[];
  params?: Partial<VerificationPlan["params"]>;
  target: VerificationPlan["target"];
  reference: VerificationPlan["reference"];
  probeVersions: Record<string, string>;
}

export function buildPlan(i: PlanInput): { plan: VerificationPlan; planDigest: string; configDigest: string } {
  const p = i.params?.lite ? { ...i.params, samplesPerItem: 1, determinismRepeats: 2, performanceRequests: 2, performanceConcurrency: 1, contextProbeTokens: [1000], confirmationRounds: 0 } : (i.params ?? {});
  const plan: VerificationPlan = {
    suiteKey: i.suite.key, suiteVersion: i.suite.version, suiteDigest: i.suite.digest, methods: i.methods,
    params: {
      temperature: p.temperature ?? 0, seed: p.seed ?? null, maxTokens: p.maxTokens ?? 1024, samplesPerItem: p.samplesPerItem ?? 1,
      determinismRepeats: p.determinismRepeats ?? 5, performanceRequests: p.performanceRequests ?? 10, performanceConcurrency: p.performanceConcurrency ?? 4,
      contextProbeTokens: p.contextProbeTokens ?? [1000, 4000], integrityContextTokenCap: p.integrityContextTokenCap ?? 16000,
      confirmationRounds: p.confirmationRounds ?? 2, hashArtifacts: p.hashArtifacts ?? false, requestTimeoutMs: p.requestTimeoutMs ?? 120000, toolsOnly: p.toolsOnly ?? false, lite: p.lite ?? false,
    },
    probeVersions: i.probeVersions, target: i.target, reference: i.reference,
  };
  // Digest of the *experiment*: everything that determines what is measured, none of the volatile fields.
  const configDigest = digestOf({ suite: [plan.suiteKey, plan.suiteVersion, plan.suiteDigest], params: plan.params, probeVersions: plan.probeVersions, target: plan.target, reference: plan.reference });
  return { plan, planDigest: digestOf({ ...plan, methods: [...plan.methods].sort() }), configDigest };
}

export function buildArtifact(plan: VerificationPlan, planDigest: string, configDigest: string, probes: ProbeRecord[]): EvidenceArtifact {
  const body = { schemaVersion: 1 as const, artifactId: newId(), createdAt: new Date().toISOString(), engineVersion: ENGINE_VERSION, plan, planDigest, configDigest, probes };
  return { ...body, artifactDigest: digestOf(body) };
}

export function verifyArtifact(raw: unknown): { valid: boolean; artifact?: EvidenceArtifact; problems: string[] } {
  const parsed = evidenceArtifactSchema.safeParse(raw);
  if (!parsed.success) return { valid: false, problems: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`) };
  const { artifactDigest, ...rest } = parsed.data;
  const problems: string[] = [];
  // digest is computed over the raw (pre-default) object shape, so compare against the raw input too
  const { artifactDigest: rd, ...rawRest } = raw as any;
  if (digestOf(rawRest) !== artifactDigest && digestOf(rest) !== artifactDigest) problems.push("artifactDigest does not match content (evidence was modified)");
  if (digestOf({ ...rawRest.plan, methods: [...rawRest.plan.methods].sort() }) !== rawRest.planDigest) problems.push("planDigest does not match plan");
  return { valid: problems.length === 0, artifact: parsed.data, problems };
}

export function writeArtifact(storageDir: string, artifact: EvidenceArtifact) {
  const rel = join("evidence", artifact.createdAt.slice(0, 10), `${artifact.artifactId}.json`);
  const abs = join(storageDir, rel);
  mkdirSync(dirname(abs), { recursive: true });
  const text = canonicalJson(artifact);
  writeFileSync(abs, text, { flag: "wx" }); // wx: never overwrite existing evidence
  return { path: rel.replaceAll("\\", "/"), sha256: sha256(text), bytes: Buffer.byteLength(text) };
}
/** Pure variant for non-filesystem storage (e.g. R2): where to put it, and what to put. */
export function serializeArtifact(artifact: EvidenceArtifact) {
  const path = `evidence/${artifact.createdAt.slice(0, 10)}/${artifact.artifactId}.json`;
  const text = canonicalJson(artifact);
  return { path, text, sha256: sha256(text), bytes: new TextEncoder().encode(text).length };
}
export const verifyArtifactText = (text: string) => verifyArtifact(JSON.parse(text));
export function readArtifact(storageDir: string, path: string) {
  return verifyArtifact(JSON.parse(readFileSync(join(storageDir, path), "utf8")));
}
