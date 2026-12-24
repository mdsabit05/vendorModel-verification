import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { secureHeaders } from "hono/secure-headers";
import { schema, sql } from "@vv/database";
import { env } from "./config/env";
import { auth } from "./lib/auth";
import { publicReports } from "./routes/public";
import { db } from "./lib/db";
import { HttpError } from "./lib/http";
import { requireAdmin, requireAuth, type AuthVars } from "./middleware/auth";
import { alertsRoutes } from "./routes/alerts";
import { discover } from "./routes/discover";
import { inventory } from "./routes/inventory";
import { overview } from "./routes/overview";
import { verification } from "./routes/verification";

export const app = new Hono<{ Variables: AuthVars }>();
app.use("*", logger());
app.use("*", secureHeaders());
app.use("/api/*", cors({ origin: env.WEB_ORIGIN, credentials: true, allowHeaders: ["content-type", "authorization"], allowMethods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"] }));

app.on(["GET", "POST"], "/api/auth/*", (c) => auth.handler(c.req.raw));
app.get("/api/health", (c) => c.json({ ok: true }));
/** Tells the login page whether the next sign-up creates the administrator (only before the first account exists). */
app.get("/api/bootstrap", async (c) => {
  const [r] = await db.select({ n: sql<number>`count(*)` }).from(schema.users);
  return c.json({ needsAdmin: Number(r!.n) === 0 });
});

// Readable by any signed-in user (viewers included); registered before the admin-only router.
const pub = new Hono<{ Variables: AuthVars }>();
pub.use("*", requireAuth);
pub.route("/", publicReports);
app.route("/api/public", pub);

const api = new Hono<{ Variables: AuthVars }>();
api.use("*", requireAuth);
api.use("*", requireAdmin);
api.route("/", inventory);
api.route("/", discover);
api.route("/", verification);
api.route("/", alertsRoutes);
api.route("/", overview);
app.route("/api", api);

app.onError((e, c) => {
  if (e instanceof HttpError) return c.json({ error: e.message, details: e.details }, e.status);
  console.error(e);
  return c.json({ error: "Internal server error" }, 500);
});
app.notFound((c) => c.json({ error: "Not found" }, 404));

