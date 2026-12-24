import { randomUUID } from "node:crypto";
import { and, eq, schema } from "@vv/database";
import { SEVERITIES } from "@vv/shared-types";
import { db } from "../lib/db";
import { decryptSecret, hmacSha256 } from "../lib/crypto";

const rank = (s: string) => SEVERITIES.indexOf(s as any);

export interface Delivery { configId: string; name: string; status: "delivered" | "failed" | "skipped"; httpStatus?: number; attempts: number; at: string; error?: string }

/** POST a signed JSON event to every matching notification config. Secrets are decrypted only here. */
export async function dispatchAlert(alertId: string, payload: Record<string, unknown>, type: string, severity: string): Promise<Delivery[]> {
  const cfgs = await db.select().from(schema.notificationConfigs).where(eq(schema.notificationConfigs.enabled, true));
  const out: Delivery[] = [];
  for (const cfg of cfgs) {
    const base = { configId: cfg.id, name: cfg.name, at: new Date().toISOString() };
    if (rank(severity) < rank(cfg.minSeverity) || !cfg.alertTypes.includes(type)) { out.push({ ...base, status: "skipped", attempts: 0 }); continue; }
    out.push({ ...base, ...(await post(cfg.url, cfg.secretEnc, payload)) });
  }
  await db.update(schema.alerts).set({ deliveries: out }).where(eq(schema.alerts.id, alertId));
  return out;
}

export async function post(url: string, secretEnc: string | null, payload: unknown): Promise<Pick<Delivery, "status" | "httpStatus" | "attempts" | "error">> {
  const body = JSON.stringify(payload);
  const ts = String(Math.floor(Date.now() / 1000));
  const headers: Record<string, string> = { "content-type": "application/json", "x-vv-timestamp": ts, "x-vv-delivery": randomUUID(), "user-agent": "vendor-verification/0.1" };
  if (secretEnc) headers["x-vv-signature"] = "sha256=" + hmacSha256(decryptSecret(secretEnc), `${ts}.${body}`);
  let last: { httpStatus?: number; error?: string } = {};
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const r = await fetch(url, { method: "POST", headers, body, signal: AbortSignal.timeout(10000) });
      if (r.ok) return { status: "delivered", httpStatus: r.status, attempts: attempt };
      last = { httpStatus: r.status, error: `HTTP ${r.status}` };
      if (r.status < 500 && r.status !== 429) break;
    } catch (e: any) { last = { error: String(e?.message ?? e) }; }
    await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
  }
  return { status: "failed", attempts: 3, ...last };
}
