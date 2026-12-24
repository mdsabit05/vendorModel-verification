import { Hono } from "hono";
import { and, desc, eq, schema } from "@vv/database";
import { notificationConfigInputSchema } from "@vv/validators";
import { db } from "../lib/db";
import { encryptSecret } from "../lib/crypto";
import { body, HttpError, intParam, uuid } from "../lib/http";
import { post } from "../services/webhooks";
import type { AuthVars } from "../middleware/auth";

export const alertsRoutes = new Hono<{ Variables: AuthVars }>();
const T = schema;

alertsRoutes.get("/alerts", async (c) => {
  const status = c.req.query("status"), sev = c.req.query("severity"), type = c.req.query("type"), dep = c.req.query("deploymentId");
  const rows = await db.select({ a: T.alerts, vendorName: T.vendors.name, modelName: T.models.name, deploymentLabel: T.deployments.label })
    .from(T.alerts).innerJoin(T.deployments, eq(T.deployments.id, T.alerts.deploymentId)).innerJoin(T.vendors, eq(T.vendors.id, T.deployments.vendorId)).innerJoin(T.models, eq(T.models.id, T.deployments.modelId))
    .where(and(status ? eq(T.alerts.status, status) : undefined, sev ? eq(T.alerts.severity, sev) : undefined, type ? eq(T.alerts.type, type) : undefined, dep ? eq(T.alerts.deploymentId, dep) : undefined))
    .orderBy(desc(T.alerts.createdAt)).limit(intParam(c, "limit", 100, 500));
  return c.json(rows.map((r) => ({ ...r.a, vendorName: r.vendorName, modelName: r.modelName, deploymentLabel: r.deploymentLabel })));
});
alertsRoutes.post("/alerts/:id/acknowledge", async (c) => {
  const [row] = await db.update(T.alerts).set({ status: "acknowledged", acknowledgedAt: new Date() }).where(eq(T.alerts.id, uuid(c))).returning();
  if (!row) throw new HttpError(404, "Alert not found");
  return c.json(row);
});

const safe = (n: typeof T.notificationConfigs.$inferSelect) => { const { secretEnc, ...rest } = n; return { ...rest, hasSecret: !!secretEnc }; };
alertsRoutes.get("/notifications", async (c) => c.json((await db.select().from(T.notificationConfigs).orderBy(desc(T.notificationConfigs.createdAt))).map(safe)));
alertsRoutes.post("/notifications", async (c) => {
  const n = await body(c, notificationConfigInputSchema);
  const [row] = await db.insert(T.notificationConfigs).values({ name: n.name, url: n.url, minSeverity: n.minSeverity, alertTypes: n.alertTypes, enabled: n.enabled, secretEnc: n.secret ? encryptSecret(n.secret) : null }).returning();
  return c.json(safe(row!), 201);
});
alertsRoutes.patch("/notifications/:id", async (c) => {
  const n = await body(c, notificationConfigInputSchema.partial());
  const { secret, ...rest } = n;
  const [row] = await db.update(T.notificationConfigs).set({ ...rest, ...(secret ? { secretEnc: encryptSecret(secret) } : {}) }).where(eq(T.notificationConfigs.id, uuid(c))).returning();
  if (!row) throw new HttpError(404, "Not found");
  return c.json(safe(row));
});
alertsRoutes.delete("/notifications/:id", async (c) => { await db.delete(T.notificationConfigs).where(eq(T.notificationConfigs.id, uuid(c))); return c.json({ ok: true }); });
alertsRoutes.post("/notifications/:id/test", async (c) => {
  const [cfg] = await db.select().from(T.notificationConfigs).where(eq(T.notificationConfigs.id, uuid(c)));
  if (!cfg) throw new HttpError(404, "Not found");
  const r = await post(cfg.url, cfg.secretEnc, { event: "alert.test", title: "Test notification", severity: "info", timestamp: new Date().toISOString() });
  return c.json(r);
});
