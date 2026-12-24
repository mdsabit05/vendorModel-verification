import {
  captureReferenceSnapshot, createEmbedder, createJudge, verifyArtifactText, runVerification, digestOf, sha256,
  type HistoryInput, type HistoryPoint, type ReferenceConfig,
} from "@vv/engine";
import { and, desc, eq, gte, inArray, ne, schema, sql } from "@vv/database";
import { env } from "../config/env";
import { decryptSecret } from "../lib/crypto";
import { db } from "../lib/db";
import { chunk } from "../lib/chunk";
import { storage } from "../lib/storage";
import { getSuite } from "../lib/suites";
import { dispatchAlert } from "./webhooks";

const judge = () => (env.JUDGE_BASE_URL && env.JUDGE_API_KEY && env.JUDGE_MODEL ? createJudge({ baseUrl: env.JUDGE_BASE_URL, apiKey: env.JUDGE_API_KEY, model: env.JUDGE_MODEL }) : null);
const embedder = () => (env.EMBEDDING_BASE_URL && env.EMBEDDING_API_KEY && env.EMBEDDING_MODEL ? createEmbedder({ baseUrl: env.EMBEDDING_BASE_URL, apiKey: env.EMBEDDING_API_KEY, model: env.EMBEDDING_MODEL }) : null);
export const aiCapabilities = () => ({ judge: !!judge(), embeddings: !!embedder() });

/** Register (immutable, versioned) test suite in the database; returns its row. */
export async function ensureSuite(key: string) {
  const s = getSuite(key);
  const [existing] = await db.select().from(schema.testSuites).where(and(eq(schema.testSuites.key, s.key), eq(schema.testSuites.version, s.version)));
  if (existing) {
    if (existing.digest !== s.digest) throw new Error(`Suite ${s.key}@${s.version} content changed without a version bump (digest mismatch). Bump the version in the suite file.`);
    return existing;
  }
  const [row] = await db.insert(schema.testSuites).values({ key: s.key, version: s.version, title: s.title, digest: s.digest, manifest: { itemCount: s.items.length, categories: [...new Set(s.items.map((i) => i.category))], probeVersions: s.probeVersions, itemIds: s.items.map((i) => i.id) } }).returning();
  return row!;
}

export async function createRun(deploymentId: string, opts: { suiteKey?: string; methods?: string[]; params?: Record<string, unknown>; trigger?: "manual" | "scheduled" | "confirmation"; parentRunId?: string }) {
  const suite = await ensureSuite(opts.suiteKey ?? "core");
  const [dep] = await db.select().from(schema.deployments).where(eq(schema.deployments.id, deploymentId));
  if (!dep) throw new Error("deployment not found");
  const [run] = await db.insert(schema.verificationRuns).values({
    deploymentId, suiteId: suite.id, trigger: opts.trigger ?? "manual", parentRunId: opts.parentRunId,
    plan: { suiteKey: suite.key, methods: opts.methods ?? (dep.planMethods.length ? dep.planMethods : null), params: { ...dep.planParams, ...opts.params } },
  }).returning();
  return run!;
}

async function buildHistory(deploymentId: string, excludeRunId: string, baselineRunId: string | null): Promise<HistoryInput> {
  const rows = await db.select({ id: schema.verificationRuns.id, at: schema.verificationRuns.finishedAt, analysis: schema.verificationRuns.analysis, configDigest: schema.verificationRuns.configDigest })
    .from(schema.verificationRuns)
    .where(and(eq(schema.verificationRuns.deploymentId, deploymentId), eq(schema.verificationRuns.status, "completed"), ne(schema.verificationRuns.id, excludeRunId), ne(schema.verificationRuns.trigger, "confirmation")))
    .orderBy(desc(schema.verificationRuns.finishedAt)).limit(30);
  const pt = (r: (typeof rows)[number]): HistoryPoint | null => {
    const t = (r.analysis as any)?.tracked;
    return t ? { runId: r.id, at: (r.at ?? new Date()).toISOString(), metrics: t.metrics ?? {}, fingerprints: t.fingerprints ?? {}, configDigest: r.configDigest } : null;
  };
  const series = rows.map(pt).filter((x): x is HistoryPoint => !!x).reverse();
  let baseline: HistoryPoint | null = null;
  if (baselineRunId) {
    const [b] = await db.select({ id: schema.verificationRuns.id, at: schema.verificationRuns.finishedAt, analysis: schema.verificationRuns.analysis, configDigest: schema.verificationRuns.configDigest }).from(schema.verificationRuns).where(eq(schema.verificationRuns.id, baselineRunId));
    baseline = b ? pt(b) : null;
  }
  const [snap] = await db.select().from(schema.deploymentSnapshots).where(eq(schema.deploymentSnapshots.deploymentId, deploymentId)).orderBy(desc(schema.deploymentSnapshots.createdAt)).limit(1);
  return { baselineRunId, baseline, series, previousSnapshot: snap ? { digest: snap.digest, data: snap.data as Record<string, unknown> } : null };
}

export async function executeRun(runId: string, signal?: AbortSignal) {
  const [run] = await db.select().from(schema.verificationRuns).where(eq(schema.verificationRuns.id, runId));
  if (!run) throw new Error("run not found");
  if (run.status !== "queued") return;
  await db.update(schema.verificationRuns).set({ status: "running", startedAt: new Date() }).where(eq(schema.verificationRuns.id, runId));
  try {
    const [dep] = await db.select().from(schema.deployments).where(eq(schema.deployments.id, run.deploymentId));
    const [vendor] = await db.select().from(schema.vendors).where(eq(schema.vendors.id, dep!.vendorId));
    const [model] = await db.select().from(schema.models).where(eq(schema.models.id, dep!.modelId));
    const planSpec = run.plan as { suiteKey: string; methods: any[] | null; params: any };
    const suite = getSuite(planSpec.suiteKey);

    let reference: ReferenceConfig = null;
    const lite = !!env.VV_LITE || (planSpec.params as any)?.lite;
    const [liteSnap] = lite ? await db.select().from(schema.referenceSnapshots).where(and(eq(schema.referenceSnapshots.modelId, model!.id), eq(schema.referenceSnapshots.suiteKey, suite.key), eq(schema.referenceSnapshots.approved, true))).orderBy(desc(schema.referenceSnapshots.createdAt)).limit(1) : [];
    if (liteSnap) reference = { kind: "snapshot", records: liteSnap.records as any, digest: liteSnap.digest, repo: model!.referenceRepo, revision: model!.referenceRevision, model: model!.referenceModelId };
    else if (model!.referenceBaseUrl && model!.referenceApiKeyEnc && model!.referenceModelId)
      reference = { kind: "endpoint", baseUrl: model!.referenceBaseUrl, apiKey: decryptSecret(model!.referenceApiKeyEnc), model: model!.referenceModelId, repo: model!.referenceRepo, revision: model!.referenceRevision, providerPin: model!.referenceProviderPin };
    else {
      const [snap] = await db.select().from(schema.referenceSnapshots).where(and(eq(schema.referenceSnapshots.modelId, model!.id), eq(schema.referenceSnapshots.suiteKey, suite.key), eq(schema.referenceSnapshots.approved, true))).orderBy(desc(schema.referenceSnapshots.createdAt)).limit(1);
      if (snap) reference = { kind: "snapshot", records: snap.records as any, digest: snap.digest, repo: model!.referenceRepo, revision: model!.referenceRevision, model: model!.referenceModelId };
    }
    const history = await buildHistory(dep!.id, run.id, dep!.approvedBaselineRunId);
    let baselineArtifact = null;
    if (dep!.approvedBaselineRunId) {
      const [b] = await db.select({ p: schema.verificationRuns.artifactPath }).from(schema.verificationRuns).where(eq(schema.verificationRuns.id, dep!.approvedBaselineRunId));
      if (b?.p) { const txt = await storage().getText(b.p); const r = txt ? verifyArtifactText(txt) : null; if (r?.valid) baselineArtifact = r.artifact!; }
    }
    let lastProgress = 0;
    const out = await runVerification({
      suite, methods: planSpec.methods ?? undefined, params: env.VV_LITE ? { ...(planSpec.params as object), lite: true } : planSpec.params, history, baselineArtifact, reference, signal,
      judge: judge(), embedder: embedder(), storageDir: env.STORAGE_DIR, store: (p, t) => storage().put(p, t), vendorName: vendor!.name, modelName: model!.name, deploymentLabel: dep!.label,
      target: {
        baseUrl: dep!.baseUrl, apiKey: decryptSecret(dep!.apiKeyEnc), model: dep!.vendorModelId, claimedRevision: dep!.claimedRevision, claimedPrecision: dep!.claimedPrecision, claimedQuantMethod: dep!.claimedQuantMethod,
        declaredContextWindow: dep!.declaredContextWindow, providerPin: dep!.providerPin, weightsUrl: dep!.weightsUrl, runtimeConfigUrl: dep!.runtimeConfigUrl, declaredArtifactHashes: dep!.declaredArtifactHashes as any, pricing: dep!.pricing as any,
      },
      onProgress: (m) => { if (Date.now() - lastProgress > 700) { lastProgress = Date.now(); void db.update(schema.verificationRuns).set({ progress: { message: m, at: new Date().toISOString() } }).where(eq(schema.verificationRuns.id, runId)); } },
    });

    // ---- persist: evidence tables are append-only (DB triggers enforce it) ----
    const art = out.artifact;
    const reportRel = `reports/${run.id}.md`;
    await storage().put(reportRel, out.reportMarkdown, { overwrite: true });
    const slim = Object.fromEntries(Object.entries(out.analyses).map(([k, a]) => [k, a]));
    // D1/SQLite have no interactive transactions, so: do the reads first, then write everything in one atomic batch.
    const stmts: any[] = [];
    stmts.push(db.update(schema.verificationRuns).set({
      status: "completed", finishedAt: new Date(), planDigest: art.planDigest, configDigest: art.configDigest, artifactPath: out.stored.path, artifactDigest: art.artifactDigest,
      verdict: out.verdict.overall, verdictDetail: out.verdict as any, analysis: { ...slim, tracked: out.tracked, comparison: out.comparison } as any, progress: null,
      plan: { ...(run.plan as object), resolved: art.plan } as any,
    }).where(eq(schema.verificationRuns.id, run.id)));
    // D1: max 100 bound parameters per statement and ~2 MB per row. The complete, untruncated records stay in the stored artifact.
    const dbRecord = (p: any) => { const t = JSON.stringify(p); return t.length > 900_000 ? { id: p.id, method: p.method, probe: p.probe, role: p.role, truncated: true, note: "Record too large for the database; see the evidence artifact file." } : p; };
    for (const part of chunk(art.probes, 7))
      stmts.push(db.insert(schema.probeResults).values(part.map((p) => ({ runId: run.id, recordId: p.id, method: p.method, probe: p.probe, probeVersion: p.probeVersion, itemId: p.itemId, role: p.role, ok: !p.error, latencyMs: p.latencyMs, record: dbRecord(p) as any }))));
    stmts.push(db.insert(schema.evidenceItems).values([
      { runId: run.id, kind: "artifact", path: out.stored.path, sha256: out.stored.sha256, bytes: out.stored.bytes },
      { runId: run.id, kind: "report-md", path: reportRel.replaceAll("\\", "/"), sha256: sha256(out.reportMarkdown), bytes: new TextEncoder().encode(out.reportMarkdown).length },
    ]));
    const scores: (typeof schema.qualityScores.$inferInsert)[] = [];
    const b = out.analyses.benchmark?.metrics;
    if (b?.accuracy && b.n) scores.push({ runId: run.id, deploymentId: dep!.id, method: "benchmark", metric: "benchmark.accuracy", value: b.accuracy.value, ciLow: b.accuracy.low, ciHigh: b.accuracy.high, n: b.n });
    for (const [k, v] of Object.entries(out.tracked.metrics)) if (k !== "benchmark.accuracy") scores.push({ runId: run.id, deploymentId: dep!.id, method: k.split(".")[0]!, metric: k, value: v });
    for (const part of chunk(scores, 8)) stmts.push(db.insert(schema.qualityScores).values(part));
    if (out.snapshot) {
      const [last] = await db.select().from(schema.deploymentSnapshots).where(eq(schema.deploymentSnapshots.deploymentId, dep!.id)).orderBy(desc(schema.deploymentSnapshots.createdAt)).limit(1);
      if (!last || last.digest !== out.snapshot.digest) stmts.push(db.insert(schema.deploymentSnapshots).values({ deploymentId: dep!.id, runId: run.id, data: out.snapshot.data as any, digest: out.snapshot.digest }));
    }
    if (out.comparison && dep!.approvedBaselineRunId) stmts.push(db.insert(schema.comparisons).values({ baselineRunId: dep!.approvedBaselineRunId, currentRunId: run.id, compatible: out.comparison.compatible, issues: out.comparison.issues as any, result: out.comparison as any }));
    const created: { id: string; draft: (typeof out.alerts)[number] }[] = [];
    const dayAgo = new Date(Date.now() - 24 * 3600_000);
    for (const a of out.alerts) {
      const [dupe] = await db.select({ id: schema.alerts.id }).from(schema.alerts).where(and(eq(schema.alerts.deploymentId, dep!.id), eq(schema.alerts.type, a.type), eq(schema.alerts.status, "open"), gte(schema.alerts.createdAt, dayAgo))).limit(1);
      if (dupe) continue;
      const alertId = crypto.randomUUID();
      stmts.push(db.insert(schema.alerts).values({ id: alertId, deploymentId: dep!.id, runId: run.id, type: a.type, severity: a.severity, title: a.title, change: a.change, previous: a.previous as any, current: a.current as any, evidence: a.evidence }));
      created.push({ id: alertId, draft: a });
    }
    await db.batch(stmts as [any, ...any[]]);
    for (const m of created) {
      await dispatchAlert(m.id, {
        event: "alert.created", alertId: m.id, type: m.draft.type, severity: m.draft.severity, title: m.draft.title, change: m.draft.change, timestamp: new Date().toISOString(),
        vendor: { id: vendor!.id, name: vendor!.name }, model: { id: model!.id, name: model!.name }, deployment: { id: dep!.id, label: dep!.label },
        verificationRun: { id: run.id, verdict: out.verdict.overall, artifactDigest: art.artifactDigest }, previous: m.draft.previous, current: m.draft.current, evidence: m.draft.evidence,
      }, m.draft.type, m.draft.severity).catch((e) => console.error("webhook dispatch failed", e));
    }
    return out;
  } catch (e: any) {
    await db.update(schema.verificationRuns).set({ status: signal?.aborted ? "cancelled" : "failed", error: String(e?.stack ?? e).slice(0, 4000), finishedAt: new Date(), progress: null }).where(eq(schema.verificationRuns.id, runId));
    throw e;
  }
}

export async function runCaptureReference(modelId: string, suiteKey: string, label: string) {
  const [model] = await db.select().from(schema.models).where(eq(schema.models.id, modelId));
  if (!model?.referenceBaseUrl || !model.referenceApiKeyEnc || !model.referenceModelId) throw new Error("model has no reference endpoint configured");
  const suiteRow = await ensureSuite(suiteKey);
  const suite = getSuite(suiteKey);
  const snap = await captureReferenceSnapshot({ baseUrl: model.referenceBaseUrl, apiKey: decryptSecret(model.referenceApiKeyEnc), model: model.referenceModelId, providerPin: model.referenceProviderPin, suite, plan: env.VV_LITE ? { lite: true } : undefined });
  if (snap.failed > snap.records.length / 4) throw new Error(`reference capture failed: ${snap.failed}/${snap.records.length} probes errored`);
  const clean = snap.records.filter((r) => !r.error);
  const [row] = await db.insert(schema.referenceSnapshots).values({ modelId, label, referenceRevision: model.referenceRevision, suiteKey: suiteRow.key, probeVersions: suite.probeVersions, records: clean as any, digest: snap.digest, approved: true }).returning();
  return row!;
}

export async function scheduleTick() {
  const deps = await db.select().from(schema.deployments).where(eq(schema.deployments.monitoringEnabled, true));
  const now = Date.now();
  let started = 0;
  for (const d of deps) {
    const every = (d.monitoringIntervalMinutes ?? 360) * 60_000;
    if (d.lastScheduledAt && now - d.lastScheduledAt.getTime() < every) continue;
    const [active] = await db.select({ id: schema.verificationRuns.id }).from(schema.verificationRuns).where(and(eq(schema.verificationRuns.deploymentId, d.id), inArray(schema.verificationRuns.status, ["queued", "running"]))).limit(1);
    if (active) continue;
    await db.update(schema.deployments).set({ lastScheduledAt: new Date() }).where(eq(schema.deployments.id, d.id));
    const run = await createRun(d.id, { trigger: "scheduled" });
    const { enqueueRun } = await import("../jobs/queue");
    await enqueueRun(run.id);
    started++;
  }
  return started;
}
void digestOf;
