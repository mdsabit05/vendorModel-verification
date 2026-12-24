import { drizzle as drizzleD1, type DrizzleD1Database } from "drizzle-orm/d1";
import * as schema from "./schema/index";

export type Db = DrizzleD1Database<typeof schema>;

/** Cloudflare D1 (used by the deployed Worker). */
export const createD1Db = (d1: unknown): Db => drizzleD1(d1 as any, { schema });

/**
 * Local SQLite file via libsql (development, tests, the local migration script). Loaded lazily so the Worker bundle
 * never pulls in the native client. The libsql and D1 drizzle drivers expose the same query API.
 */
export async function createLocalDb(url: string): Promise<{ db: Db; close: () => void }> {
  const [{ createClient }, { drizzle }] = await Promise.all([import("@libsql/client"), import("drizzle-orm/libsql")]);
  const client = createClient({ url });
  return { db: drizzle(client, { schema }) as unknown as Db, close: () => client.close() };
}
