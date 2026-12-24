import type { MiddlewareHandler } from "hono";
import { timingSafeEqual } from "node:crypto";
import { env } from "../config/env";
import { auth } from "../lib/auth";

export type AuthVars = { user: { id: string; email: string; name: string; role: "admin" | "viewer" } | null; apiToken: boolean };

/** Requires a signed-in session of any role. */
export const requireAuth: MiddlewareHandler<{ Variables: AuthVars }> = async (c, next) => {
  // read-only alert polling for external systems via a static bearer token
  const h = c.req.header("authorization");
  if (env.ALERTS_API_TOKEN && h?.startsWith("Bearer ") && c.req.method === "GET" && c.req.path.startsWith("/api/alerts")) {
    const a = Buffer.from(h.slice(7)), b = Buffer.from(env.ALERTS_API_TOKEN);
    if (a.length === b.length && timingSafeEqual(a, b)) { c.set("apiToken", true); return next(); }
  }
  const session = await auth.api.getSession({ headers: c.req.raw.headers });
  if (!session) return c.json({ error: "Unauthorized" }, 401);
  c.set("user", { id: session.user.id, email: session.user.email, name: session.user.name, role: (session.user as any).role === "admin" ? "admin" : "viewer" });
  return next();
};

/** Everything except the public report routes is admin-only (the alerts bearer token is allowed through requireAuth first). */
export const requireAdmin: MiddlewareHandler<{ Variables: AuthVars }> = async (c, next) => {
  if (c.get("apiToken")) return next();
  if (c.get("user")?.role !== "admin") return c.json({ error: "Forbidden: administrator access required" }, 403);
  return next();
};
