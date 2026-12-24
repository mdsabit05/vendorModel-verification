import { Hono } from "hono";
import { and, desc, eq, inArray, schema, sql } from "@vv/database";
import { compareArtifacts, verifyArtifactText } from "@vv/engine";
import { storage } from "../lib/storage";
import { db } from "../lib/db";
import { env } from "../config/env";
import { HttpError, intParam, uuid } from "../lib/http";
import { stripBulk } from "./inventory";
import { readableReport } from "../lib/reportText";
import type { AuthVars } from "../middleware/auth";

export const verification = new Hono<{ Variables: AuthVars }>();
const T = schema;

const runCols = { id: T.verificationRuns.id, deploymentId: T.verificationRuns.deploymentId, trigger: T.verificationRuns.trigger, status: T.verificationRuns.status, verdict: T.verificationRuns.verdict, planDigest: T.verificationRuns.planDigest, artifactDigest: T.verificationRuns.artifactDigest, queuedAt: T.verificationRuns.queuedAt, startedAt: T.verificationRuns.startedAt, finishedAt: T.verificationRuns.finishedAt, progress: T.verificationRuns.progress, error: T.verificationRuns.error };

verification.get("/runs", async (c) => {
  const dep = c.req.query("deploymentId"), status = c.req.query("status"), verdict = c.req.query("verdict");
  const rows = await db.select({ ...runCols, vendorName: T.vendors.name, modelName: T.models.name, deploymentLabel: T.deployments.label }).from(T.verificationRuns)
    .innerJoin(T.deployments, eq(T.deployments.id, T.verificationRuns.deploymentId)).innerJoin(T.vendors, eq(T.vendors.id, T.deployments.vendorId)).innerJoin(T.models, eq(T.models.id, T.deployments.modelId))
    .where(and(dep ? eq(T.verificationRuns.deploymentId, dep) : undefined, status ? eq(T.verificationRuns.status, status) : undefined, verdict ? eq(T.verificationRuns.verdict, verdict) : undefined))
    .orderBy(desc(T.verificationRuns.queuedAt)).limit(intParam(c, "limit", 50, 200)).offset(Number(c.req.query("offset") ?? 0) || 0);
  return c.json(rows);
});

verification.get("/runs/:id", async (c) => {
  const id = uuid(c);
  const [r] = await db.select({ run: T.verificationRuns, vendor: T.vendors, model: T.models, dep: T.deployments }).from(T.verificationRuns)
    .innerJoin(T.deployments, eq(T.deployments.id, T.verificationRuns.deploymentId)).innerJoin(T.vendors, eq(T.vendors.id, T.deployments.vendorId)).innerJoin(T.models, eq(T.models.id, T.deployments.modelId)).where(eq(T.verificationRuns.id, id));
  if (!r) throw new HttpError(404, "Run not found");
  const items = await db.select().from(T.evidenceItems).where(eq(T.evidenceItems.runId, id));
  const { run } = r;
  return c.json({ run: { ...run, analysis: stripBulk(run.analysis) }, vendor: r.vendor, model: { id: r.model.id, name: r.model.name }, deployment: { id: r.dep.id, label: r.dep.label, baseUrl: r.dep.baseUrl, isBaseline: r.dep.approvedBaselineRunId === id }, evidenceItems: items });
});

/** Full (unstripped) analysis of one method, e.g. every benchmark item. */
/**
 * Permanently deletes a run, its evidence rows and its files. Evidence tables are append-only (DB triggers block DELETE),
 * so this deliberately disables triggers for this one transaction only. Intended for the administrator removing mistakes or test runs.
 */
verification.delete("/runs/:id", async (c) => {
  const id = uuid(c, "id");
  const [run] = await db.select({ status: T.verificationRuns.status, artifactPath: T.verificationRuns.artifactPath }).from(T.verificationRuns).where(eq(T.verificationRuns.id, id));
  if (!run) throw new HttpError(404, "Run not found");
  if (run.status === "queued" || run.status === "running") throw new HttpError(409, "This run is still in progress; wait for it to finish before deleting it");
  const items = await db.select({ path: T.evidenceItems.path }).from(T.evidenceItems).where(eq(T.evidenceItems.runId, id));
  // One atomic batch (D1/SQLite have no interactive transactions): open the append-only guard, delete, close it again.
  // If any statement fails the whole batch, including the flag, is rolled back.
  const flag = (v: 0 | 1) => sql`update vv_flags set v = ${v} where k = 'allow_delete'`;
  await db.batch([
    db.run(flag(1)),
    db.run(sql`delete from probe_results where run_id = ${id}`),
    db.run(sql`delete from quality_scores where run_id = ${id}`),
    db.run(sql`delete from evidence_items where run_id = ${id}`),
    db.run(sql`delete from deployment_snapshots where run_id = ${id}`),
    db.run(sql`delete from comparisons where baseline_run_id = ${id} or current_run_id = ${id}`),
    db.run(sql`delete from alerts where run_id = ${id}`),
    db.run(sql`delete from published_reports where run_id = ${id}`),
    db.run(sql`update deployments set approved_baseline_run_id = null where approved_baseline_run_id = ${id}`),
    db.run(sql`update verification_runs set parent_run_id = null where parent_run_id = ${id}`),
    db.run(sql`delete from verification_runs where id = ${id}`),
    db.run(flag(0)),
  ] as any);
  // Files go after the commit (the storage layer never reaches outside its own root/bucket).
  for (const rel of new Set([...items.map((i) => i.path), run.artifactPath].filter((p): p is string => !!p))) await storage().remove(rel);
  return c.json({ ok: true });
});

verification.get("/runs/:id/analysis/:method", async (c) => {
  const [r] = await db.select({ analysis: T.verificationRuns.analysis }).from(T.verificationRuns).where(eq(T.verificationRuns.id, uuid(c)));
  const a = (r?.analysis as any)?.[c.req.param("method")];
  if (!a) throw new HttpError(404, "No analysis for that method");
  return c.json(a);
});

verification.get("/runs/:id/probes", async (c) => {
  const id = uuid(c);
  const conds = [eq(T.probeResults.runId, id)];
  for (const k of ["method", "role", "probe"] as const) { const v = c.req.query(k); if (v) conds.push(eq(T.probeResults[k], v)); }
  if (c.req.query("ok") !== undefined) conds.push(eq(T.probeResults.ok, c.req.query("ok") === "true"));
  const rows = await db.select({ id: T.probeResults.id, recordId: T.probeResults.recordId, method: T.probeResults.method, probe: T.probeResults.probe, probeVersion: T.probeResults.probeVersion, itemId: T.probeResults.itemId, role: T.probeResults.role, ok: T.probeResults.ok, latencyMs: T.probeResults.latencyMs }).from(T.probeResults).where(and(...conds)).orderBy(T.probeResults.createdAt).limit(intParam(c, "limit", 100, 500)).offset(Number(c.req.query("offset") ?? 0) || 0);
  const [{ n }] = (await db.select({ n: sql<number>`count(*)` }).from(T.probeResults).where(and(...conds))) as [{ n: number }];
  return c.json({ total: n, rows });
});

verification.get("/evidence/probes/:recordId", async (c) => {
  const [r] = await db.select().from(T.probeResults).where(eq(T.probeResults.recordId, c.req.param("recordId")));
  if (!r) throw new HttpError(404, "Evidence record not found");
  return c.json(r);
});

verification.get("/runs/:id/artifact", async (c) => {
  const [r] = await db.select({ p: T.verificationRuns.artifactPath }).from(T.verificationRuns).where(eq(T.verificationRuns.id, uuid(c)));
  if (!r?.p) throw new HttpError(404, "No artifact");
  c.header("content-type", "application/json"); c.header("content-disposition", `attachment; filename="evidence-${c.req.param("id")}.json"`);
  const text = await storage().getText(r.p);
  if (text === null) throw new HttpError(404, "Artifact file is missing");
  return c.body(text);
});

/** Re-hash the stored artifact and check it against the digest recorded in the database. */
verification.get("/runs/:id/integrity", async (c) => {
  const [r] = await db.select({ p: T.verificationRuns.artifactPath, d: T.verificationRuns.artifactDigest }).from(T.verificationRuns).where(eq(T.verificationRuns.id, uuid(c)));
  if (!r?.p) throw new HttpError(404, "No artifact");
  const text = await storage().getText(r.p);
  if (text === null) throw new HttpError(404, "Artifact file is missing");
  const v = verifyArtifactText(text);
  return c.json({ valid: v.valid && v.artifact?.artifactDigest === r.d, problems: v.problems, recordedDigest: r.d, fileDigest: v.artifact?.artifactDigest ?? null });
});

/** Offline comparison of any two runs' stored artifacts (no vendor API involved). */
verification.get("/runs/:id/compare/:otherId", async (c) => {
  const rows = await db.select({ id: T.verificationRuns.id, p: T.verificationRuns.artifactPath }).from(T.verificationRuns).where(inArray(T.verificationRuns.id, [c.req.param("id"), c.req.param("otherId")]));
  const get = async (id: string) => {
    const p = rows.find((x) => x.id === id)?.p; if (!p) throw new HttpError(404, `No artifact for run ${id}`);
    const text = await storage().getText(p); if (text === null) throw new HttpError(404, `Artifact file for run ${id} is missing`);
    const v = verifyArtifactText(text); if (!v.valid) throw new HttpError(409, `Artifact ${id} failed integrity check: ${v.problems.join("; ")}`);
    return v.artifact!;
  };
  const baseline = await get(c.req.param("id")), current = await get(c.req.param("otherId"));
  const cmp = await compareArtifacts(baseline, current);
  // trim big per-item arrays
  return c.json(JSON.parse(JSON.stringify(cmp, (k, v) => (k === "flipped" && Array.isArray(v) ? v.slice(0, 50) : v))));
});

/* ---------------- reports ---------------- */
verification.get("/reports", async (c) => {
  const rows = await db.select({ runId: T.verificationRuns.id, verdict: T.verificationRuns.verdict, finishedAt: T.verificationRuns.finishedAt, vendorName: T.vendors.name, modelName: T.models.name, deploymentLabel: T.deployments.label, deploymentId: T.deployments.id, published: sql<number>`${T.publishedReports.runId} is not null` })
    .from(T.verificationRuns).leftJoin(T.publishedReports, eq(T.publishedReports.runId, T.verificationRuns.id)).innerJoin(T.deployments, eq(T.deployments.id, T.verificationRuns.deploymentId)).innerJoin(T.vendors, eq(T.vendors.id, T.deployments.vendorId)).innerJoin(T.models, eq(T.models.id, T.deployments.modelId))
    .where(eq(T.verificationRuns.status, "completed")).orderBy(desc(T.verificationRuns.finishedAt)).limit(intParam(c, "limit", 50, 200));
  return c.json(rows.map((r) => ({ ...r, published: !!r.published })));
});
verification.get("/reports/:runId", async (c) => {
  const id = uuid(c, "runId");
  const [it] = await db.select().from(T.evidenceItems).where(and(eq(T.evidenceItems.runId, id), eq(T.evidenceItems.kind, "report-md")));
  const [run] = await db.select({ verdict: T.verificationRuns.verdict, detail: T.verificationRuns.verdictDetail, finishedAt: T.verificationRuns.finishedAt }).from(T.verificationRuns).where(eq(T.verificationRuns.id, id));
  const text = it ? await storage().getText(it.path) : null;
  if (!it || text === null) throw new HttpError(404, "Report not found");
  return c.json({ runId: id, markdown: readableReport(text), sha256: it.sha256, ...run });
});

verification.post("/reports/:runId/publish", async (c) => {
  const id = uuid(c, "runId");
  const [run] = await db.select({ status: T.verificationRuns.status }).from(T.verificationRuns).where(eq(T.verificationRuns.id, id));
  if (!run) throw new HttpError(404, "Run not found");
  if (run.status !== "completed") throw new HttpError(409, "Only completed runs can be published");
  const body = ((await c.req.json().catch(() => ({}))) ?? {}) as { title?: unknown; note?: unknown };
  const clean = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
  const values = { title: clean(body.title, 160), note: clean(body.note, 1000), publishedBy: c.get("user")?.id ?? null };
  await db.insert(T.publishedReports).values({ runId: id, ...values }).onConflictDoUpdate({ target: T.publishedReports.runId, set: values });
  return c.json({ ok: true });
});
verification.delete("/reports/:runId/publish", async (c) => {
  await db.delete(T.publishedReports).where(eq(T.publishedReports.runId, uuid(c, "runId")));
  return c.json({ ok: true });
});

verification.get("/evidence/items", async (c) => {
  const rows = await db.select().from(T.evidenceItems).orderBy(desc(T.evidenceItems.createdAt)).limit(intParam(c, "limit", 50, 200));
  return c.json(rows);
});
