import { readdirSync } from "node:fs";
import { Hono } from "hono";
import { sql } from "@vv/database";
import { db } from "../lib/db";
import { norm } from "../lib/rows";
import { env } from "../config/env";
import { queueHealthy } from "../jobs/queue";
import { bundledSuiteKeys } from "../lib/suites";
import { aiCapabilities } from "../services/runs";
import type { AuthVars } from "../middleware/auth";

export const overview = new Hono<{ Variables: AuthVars }>();

overview.get("/dashboard", async (c) => {
  const q = async (s: ReturnType<typeof sql>, json: string[] = []) => norm(await db.all(s), { json });
  const [counts] = await q(sql`select (select count(*) from vendors) as vendors, (select count(*) from models) as models, (select count(*) from deployments) as deployments, (select count(*) from alerts where status='open') as open_alerts, (select count(*) from verification_runs where status in ('queued','running')) as active_runs`);
  const latest = await q(sql`
    select d.id as deployment_id, d.label, v.name as vendor_name, m.name as model_name, r.id as run_id, r.verdict, r.finished_at, r.verdict_detail,
      json_extract(r.analysis, '$.benchmark.metrics.accuracy') as accuracy, json_extract(r.analysis, '$.drift.metrics.state') as drift_state,
      json_extract(r.analysis, '$.performance.metrics.ttftMs.p50') as ttft_p50, json_extract(r.analysis, '$.performance.metrics.availability') as availability,
      json_extract(r.analysis, '$.quantization.evidenceClass') as quant_class
    from deployments d join vendors v on v.id=d.vendor_id join models m on m.id=d.model_id
    left join verification_runs r on r.id = (select r2.id from verification_runs r2 where r2.deployment_id=d.id and r2.status='completed' order by r2.finished_at desc limit 1) order by d.created_at desc`, ["accuracy", "verdict_detail"]);
  const trend = await q(sql`select q.deployment_id, d.label, q.value, q.ci_low, q.ci_high, q.n, q.created_at from quality_scores q join deployments d on d.id=q.deployment_id where q.metric='benchmark.accuracy' and q.created_at > (unixepoch() - 90 * 86400) * 1000 order by q.created_at`);
  const incidents = await q(sql`select a.*, v.name as vendor_name, m.name as model_name, d.label as deployment_label from alerts a join deployments d on d.id=a.deployment_id join vendors v on v.id=d.vendor_id join models m on m.id=d.model_id order by a.created_at desc limit 8`, ["previous", "current", "evidence", "deliveries"]);
  const changes = await q(sql`select s.id, s.created_at, s.digest, d.id as deployment_id, d.label, v.name as vendor_name from deployment_snapshots s join deployments d on d.id=s.deployment_id join vendors v on v.id=d.vendor_id where exists (select 1 from deployment_snapshots p where p.deployment_id=s.deployment_id and p.created_at < s.created_at) order by s.created_at desc limit 8`);
  const history = await q(sql`select r.id, r.verdict, r.status, r.trigger, r.queued_at, r.finished_at, d.label, v.name as vendor_name from verification_runs r join deployments d on d.id=r.deployment_id join vendors v on v.id=d.vendor_id order by r.queued_at desc limit 10`);
  return c.json({ counts, latest, trend, incidents, changes, history });
});

overview.get("/suites", async (c) => {
  const rows = norm(await db.all(sql`select key, version, title, digest, manifest, created_at from test_suites order by created_at desc`), { json: ["manifest"] });
  let files: string[] = [];
  try { files = readdirSync(`${env.BENCHMARKS_DIR}/test-suites`).filter((f) => f.endsWith(".json")).map((f) => f.replace(/\.json$/, "")); } catch { /* none */ }
  return c.json({ registered: rows, available: [...new Set([...files, ...bundledSuiteKeys()])] });
});

overview.get("/settings", async (c) => {
  let redis = false, database = false;
  try { await db.run(sql`select 1`); database = true; } catch { /* down */ }
  redis = await queueHealthy().catch(() => false);
  return c.json({ user: c.get("user"), ai: aiCapabilities(), services: { database, redis }, storageDir: env.STORAGE_DIR,
    // Shape only (never the values) so a mistyped storage credential can be diagnosed.
    storageCheck: process.env.B2_BUCKET ? { kind: "b2", endpoint: process.env.B2_ENDPOINT, bucket: process.env.B2_BUCKET, keyIdLength: (process.env.B2_KEY_ID ?? "").trim().length, keyIdStart: (process.env.B2_KEY_ID ?? "").trim().slice(0, 3), appKeyLength: (process.env.B2_APP_KEY ?? "").trim().length, appKeyStart: (process.env.B2_APP_KEY ?? "").trim().slice(0, 1) } : { kind: "r2-or-disk" }, webOrigin: env.WEB_ORIGIN, alertsApiToken: !!env.ALERTS_API_TOKEN, signupOpen: false });
});
