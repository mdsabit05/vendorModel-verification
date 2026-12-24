import { Hono } from "hono";
import { and, desc, eq, schema, sql } from "@vv/database";
import { deploymentInputSchema, modelInputSchema, vendorInputSchema, runInputSchema } from "@vv/validators";
import { z } from "zod";
import { body, HttpError, uuid } from "../lib/http";
import { db } from "../lib/db";
import { norm } from "../lib/rows";
import { encryptSecret } from "../lib/crypto";
import { enqueueJob, enqueueRun } from "../jobs/queue";
import { createRun, ensureSuite } from "../services/runs";
import type { AuthVars } from "../middleware/auth";

const ALERT_JSON = ["previous", "current", "evidence", "deliveries"];
export const inventory = new Hono<{ Variables: AuthVars }>();
const T = schema;

/* ---------------- vendors ---------------- */
inventory.get("/vendors", async (c) => {
  const rows = await db.all(sql`
    select v.*, (select count(*) from deployments d where d.vendor_id = v.id) as deployments,
      (select r.verdict from verification_runs r join deployments d on d.id = r.deployment_id where d.vendor_id = v.id and r.status='completed' order by r.finished_at desc limit 1) as latest_verdict,
      (select count(*) from alerts a join deployments d on d.id = a.deployment_id where d.vendor_id = v.id and a.status='open') as open_alerts
    from vendors v order by v.created_at desc`);
  return c.json(norm(rows));
});
inventory.post("/vendors", async (c) => {
  const v = await body(c, vendorInputSchema);
  const [row] = await db.insert(T.vendors).values({ name: v.name, website: v.website ?? null, notes: v.notes ?? null }).returning();
  return c.json(row, 201);
});
inventory.get("/vendors/:id", async (c) => {
  const id = uuid(c);
  const [vendor] = await db.select().from(T.vendors).where(eq(T.vendors.id, id));
  if (!vendor) throw new HttpError(404, "Vendor not found");
  const deps = await db.select({ d: T.deployments, model: T.models.name }).from(T.deployments).innerJoin(T.models, eq(T.models.id, T.deployments.modelId)).where(eq(T.deployments.vendorId, id));
  const depIds = deps.map((x) => x.d.id);
  const ids = sql.join(depIds.map((i) => sql`${i}`), sql`, `);
  const runs = depIds.length ? await db.all(sql`select id, deployment_id, status, verdict, trigger, queued_at, finished_at from verification_runs where deployment_id in (${ids}) order by queued_at desc limit 40`) : [];
  const alerts = depIds.length ? await db.all(sql`select * from alerts where deployment_id in (${ids}) order by created_at desc limit 30`) : [];
  return c.json({ vendor, deployments: deps.map((x) => ({ ...safeDeployment(x.d), modelName: x.model })), runs: norm(runs), alerts: norm(alerts, { json: ALERT_JSON }) });
});
inventory.patch("/vendors/:id", async (c) => {
  const v = await body(c, vendorInputSchema.partial());
  const [row] = await db.update(T.vendors).set(v).where(eq(T.vendors.id, uuid(c))).returning();
  if (!row) throw new HttpError(404, "Vendor not found");
  return c.json(row);
});

/* ---------------- models ---------------- */
const safeModel = (m: typeof T.models.$inferSelect) => { const { referenceApiKeyEnc, ...rest } = m; return { ...rest, hasReferenceKey: !!referenceApiKeyEnc }; };
inventory.get("/models", async (c) => {
  const rows = await db.all(sql`select m.*, (select count(*) from deployments d where d.model_id = m.id) as deployments, (select count(*) from reference_snapshots s where s.model_id = m.id) as snapshots from models m order by created_at desc`);
  return c.json(norm(rows).map((r: any) => { const { reference_api_key_enc, ...rest } = r; return { ...rest, has_reference_key: !!reference_api_key_enc }; }));
});
inventory.post("/models", async (c) => {
  const m = await body(c, modelInputSchema);
  const { referenceApiKey, ...rest } = m;
  const [row] = await db.insert(T.models).values({ ...rest, referenceApiKeyEnc: referenceApiKey ? encryptSecret(referenceApiKey) : null }).returning();
  return c.json(safeModel(row!), 201);
});
inventory.get("/models/:id", async (c) => {
  const id = uuid(c);
  const [m] = await db.select().from(T.models).where(eq(T.models.id, id));
  if (!m) throw new HttpError(404, "Model not found");
  const snaps = await db.select({ id: T.referenceSnapshots.id, label: T.referenceSnapshots.label, suiteKey: T.referenceSnapshots.suiteKey, digest: T.referenceSnapshots.digest, approved: T.referenceSnapshots.approved, createdAt: T.referenceSnapshots.createdAt }).from(T.referenceSnapshots).where(eq(T.referenceSnapshots.modelId, id)).orderBy(desc(T.referenceSnapshots.createdAt));
  const deps = await db.select({ d: T.deployments, vendor: T.vendors.name }).from(T.deployments).innerJoin(T.vendors, eq(T.vendors.id, T.deployments.vendorId)).where(eq(T.deployments.modelId, id));
  return c.json({ model: safeModel(m), snapshots: snaps, deployments: deps.map((x) => ({ ...safeDeployment(x.d), vendorName: x.vendor })) });
});
inventory.patch("/models/:id", async (c) => {
  const m = await body(c, modelInputSchema.partial());
  const { referenceApiKey, ...rest } = m;
  const [row] = await db.update(T.models).set({ ...rest, ...(referenceApiKey ? { referenceApiKeyEnc: encryptSecret(referenceApiKey) } : {}) }).where(eq(T.models.id, uuid(c))).returning();
  if (!row) throw new HttpError(404, "Model not found");
  return c.json(safeModel(row));
});
inventory.post("/models/:id/reference-snapshots", async (c) => {
  const id = uuid(c);
  const { label, suiteKey } = await body(c, z.object({ label: z.string().min(1).default("approved reference"), suiteKey: z.string().default("core") }));
  await ensureSuite(suiteKey);
  await enqueueJob({ kind: "capture-reference", modelId: id, suiteKey, label });
  return c.json({ queued: true }, 202);
});

/* ---------------- deployments ---------------- */
export function safeDeployment(d: typeof T.deployments.$inferSelect) { const { apiKeyEnc, ...rest } = d; return { ...rest, hasApiKey: !!apiKeyEnc }; }
inventory.get("/deployments", async (c) => {
  const rows = await db.all(sql`
    select d.id, d.label, d.base_url, d.vendor_model_id, d.claimed_precision, d.claimed_quant_method, d.claimed_revision, d.declared_context_window, d.monitoring_enabled, d.monitoring_interval_minutes, d.approved_baseline_run_id, d.created_at,
      v.id as vendor_id, v.name as vendor_name, m.id as model_id, m.name as model_name,
      lr.id as latest_run_id, lr.verdict as latest_verdict, lr.finished_at as latest_run_at, lr.status as latest_status,
      (select count(*) from alerts a where a.deployment_id = d.id and a.status = 'open') as open_alerts
    from deployments d join vendors v on v.id = d.vendor_id join models m on m.id = d.model_id
    left join verification_runs lr on lr.id = (select r.id from verification_runs r where r.deployment_id = d.id order by r.queued_at desc limit 1)
    order by d.created_at desc`);
  return c.json(norm(rows, { bool: ["monitoring_enabled"] }));
});
inventory.post("/deployments", async (c) => {
  const d = await body(c, deploymentInputSchema);
  if (!d.apiKey) throw new HttpError(422, "apiKey is required");
  const { apiKey, planParams, planMethods, ...rest } = d;
  const [row] = await db.insert(T.deployments).values({ ...rest, apiKeyEnc: encryptSecret(apiKey), planParams: planParams ?? {}, planMethods: planMethods ?? [], baseUrl: d.baseUrl.replace(/\/+$/, "") } as any).returning();
  return c.json(safeDeployment(row!), 201);
});
inventory.get("/deployments/:id", async (c) => {
  const id = uuid(c);
  const [r] = await db.select({ d: T.deployments, vendor: T.vendors, model: T.models }).from(T.deployments).innerJoin(T.vendors, eq(T.vendors.id, T.deployments.vendorId)).innerJoin(T.models, eq(T.models.id, T.deployments.modelId)).where(eq(T.deployments.id, id));
  if (!r) throw new HttpError(404, "Deployment not found");
  const runs = await db.select({ id: T.verificationRuns.id, status: T.verificationRuns.status, verdict: T.verificationRuns.verdict, trigger: T.verificationRuns.trigger, queuedAt: T.verificationRuns.queuedAt, finishedAt: T.verificationRuns.finishedAt }).from(T.verificationRuns).where(eq(T.verificationRuns.deploymentId, id)).orderBy(desc(T.verificationRuns.queuedAt)).limit(50);
  const snaps = await db.select({ id: T.deploymentSnapshots.id, digest: T.deploymentSnapshots.digest, createdAt: T.deploymentSnapshots.createdAt, runId: T.deploymentSnapshots.runId }).from(T.deploymentSnapshots).where(eq(T.deploymentSnapshots.deploymentId, id)).orderBy(desc(T.deploymentSnapshots.createdAt)).limit(20);
  const scores = await db.select().from(T.qualityScores).where(eq(T.qualityScores.deploymentId, id)).orderBy(T.qualityScores.createdAt).limit(2000);
  const alerts = await db.select().from(T.alerts).where(eq(T.alerts.deploymentId, id)).orderBy(desc(T.alerts.createdAt)).limit(30);
  const [latest] = await db.select({ id: T.verificationRuns.id, verdict: T.verificationRuns.verdict, verdictDetail: T.verificationRuns.verdictDetail, analysis: T.verificationRuns.analysis, finishedAt: T.verificationRuns.finishedAt }).from(T.verificationRuns).where(and(eq(T.verificationRuns.deploymentId, id), eq(T.verificationRuns.status, "completed"))).orderBy(desc(T.verificationRuns.finishedAt)).limit(1);
  return c.json({ deployment: safeDeployment(r.d), vendor: r.vendor, model: { ...r.model, referenceApiKeyEnc: undefined }, runs, snapshots: snaps, scores, alerts, latest: latest ? { ...latest, analysis: stripBulk(latest.analysis) } : null });
});
inventory.patch("/deployments/:id", async (c) => {
  const d = await body(c, deploymentInputSchema.partial());
  const { apiKey, planParams, planMethods, ...rest } = d;
  const [row] = await db.update(T.deployments).set({ ...rest, ...(apiKey ? { apiKeyEnc: encryptSecret(apiKey) } : {}), ...(planParams ? { planParams } : {}), ...(planMethods ? { planMethods } : {}), updatedAt: new Date() } as any).where(eq(T.deployments.id, uuid(c))).returning();
  if (!row) throw new HttpError(404, "Deployment not found");
  return c.json(safeDeployment(row));
});
inventory.post("/deployments/:id/verify", async (c) => {
  const id = uuid(c);
  const b = await c.req.json().catch(() => ({}));
  const parsed = runInputSchema.omit({ deploymentId: true }).partial().safeParse(b);
  if (!parsed.success) throw new HttpError(422, "Validation failed", parsed.error.issues);
  const run = await createRun(id, { suiteKey: parsed.data.suiteKey, methods: parsed.data.methods, params: parsed.data.params as any });
  await enqueueRun(run.id);
  return c.json(run, 202);
});
inventory.post("/deployments/:id/baseline", async (c) => {
  const id = uuid(c);
  const { runId } = await body(c, z.object({ runId: z.string().uuid() }));
  const [run] = await db.select().from(T.verificationRuns).where(and(eq(T.verificationRuns.id, runId), eq(T.verificationRuns.deploymentId, id)));
  if (!run || run.status !== "completed") throw new HttpError(409, "Run must be a completed run of this deployment");
  if (run.verdict === "UNREACHABLE") throw new HttpError(409, "Cannot approve an unreachable run as baseline");
  await db.update(T.deployments).set({ approvedBaselineRunId: runId, updatedAt: new Date() }).where(eq(T.deployments.id, id));
  return c.json({ approvedBaselineRunId: runId });
});

/** Trim heavy per-item arrays from analyses when returned in list/summary contexts. */
export function stripBulk(analysis: any) {
  if (!analysis) return analysis;
  const a = JSON.parse(JSON.stringify(analysis));
  if (a.benchmark?.metrics?.items) a.benchmark.metrics.itemsCount = a.benchmark.metrics.items.length;
  if (a.performance?.metrics?.latencySamples) delete a.performance.metrics.latencySamples;
  return a;
}
