import { Hono } from "hono";
import { desc, eq, schema as T } from "@vv/database";
import { db } from "../lib/db";
import { HttpError, intParam, uuid } from "../lib/http";
import { buildPublicSummary } from "../lib/publicSummary";
import type { AuthVars } from "../middleware/auth";

/** Read-only view of reports an administrator chose to publish. Nothing else about the instance is exposed. */
export const publicReports = new Hono<{ Variables: AuthVars }>();

const publishedJoin = () =>
  db.select({
    runId: T.verificationRuns.id, analysis: T.verificationRuns.analysis, vendorId: T.vendors.id, modelId: T.models.id, verdict: T.verificationRuns.verdict, verdictDetail: T.verificationRuns.verdictDetail, finishedAt: T.verificationRuns.finishedAt,
    vendorName: T.vendors.name, modelName: T.models.name, deploymentLabel: T.deployments.label,
    title: T.publishedReports.title, note: T.publishedReports.note, publishedAt: T.publishedReports.publishedAt,
  })
    .from(T.publishedReports)
    .innerJoin(T.verificationRuns, eq(T.verificationRuns.id, T.publishedReports.runId))
    .innerJoin(T.deployments, eq(T.deployments.id, T.verificationRuns.deploymentId))
    .innerJoin(T.vendors, eq(T.vendors.id, T.deployments.vendorId))
    .innerJoin(T.models, eq(T.models.id, T.deployments.modelId));

type Row = Awaited<ReturnType<typeof publishedJoin>>[number];

/** Viewers get a short summary only; the stored analysis, report text and evidence stay on the admin side. */
const slim = ({ verdictDetail: _v, analysis, ...r }: Row) => ({ ...r, summary: buildPublicSummary(r.verdict, analysis) });

publicReports.get("/reports", async (c) => {
  const rows = await publishedJoin().orderBy(desc(T.publishedReports.publishedAt)).limit(intParam(c, "limit", 50, 200));
  return c.json(rows.map(slim));
});

publicReports.get("/reports/:runId", async (c) => {
  const [row] = await publishedJoin().where(eq(T.publishedReports.runId, uuid(c, "runId")));
  if (!row) throw new HttpError(404, "Report not found");
  return c.json(slim(row));
});

/* Vendor and model directories: only entries that have at least one published report, and only their name + reports. */
const allPublished = () => publishedJoin().orderBy(desc(T.publishedReports.publishedAt)).limit(500);

function group(rows: Row[], key: "vendorId" | "modelId", name: "vendorName" | "modelName", extra: "vendorName" | "modelName") {
  const m = new Map<string, { id: string; name: string; reportCount: number; latestStatus: ReturnType<typeof buildPublicSummary>["status"]; latestPublishedAt: Date | string; others: Set<string> }>();
  for (const r of rows) {
    const g = m.get(r[key]) ?? { id: r[key], name: r[name], reportCount: 0, latestStatus: buildPublicSummary(r.verdict, r.analysis).status, latestPublishedAt: r.publishedAt, others: new Set<string>() };
    g.reportCount++; g.others.add(r[extra]); m.set(r[key], g); // rows are newest-first, so the first one seen is the latest
  }
  return [...m.values()].map(({ others, ...g }) => ({ ...g, related: [...others] }));
}

publicReports.get("/vendors", async (c) => c.json(group(await allPublished(), "vendorId", "vendorName", "modelName")));
publicReports.get("/models", async (c) => c.json(group(await allPublished(), "modelId", "modelName", "vendorName")));
publicReports.get("/vendors/:id", async (c) => {
  const id = uuid(c, "id");
  const rows = (await allPublished()).filter((r) => r.vendorId === id);
  if (!rows.length) throw new HttpError(404, "Vendor not found");
  return c.json({ id, name: rows[0]!.vendorName, reports: rows.map(slim) });
});
publicReports.get("/models/:id", async (c) => {
  const id = uuid(c, "id");
  const rows = (await allPublished()).filter((r) => r.modelId === id);
  if (!rows.length) throw new HttpError(404, "Model not found");
  return c.json({ id, name: rows[0]!.modelName, reports: rows.map(slim) });
});
