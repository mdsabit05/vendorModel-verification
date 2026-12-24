import { createLocalDb, type Db } from "@vv/database";

/**
 * One database handle per process: Cloudflare D1 on the Worker (set from the binding), a local SQLite file in Node
 * (development). `db` is a stable proxy so modules can import it before the handle exists.
 */
let handle: Db | null = null;
export const setDb = (d: Db) => { handle = d; };
export async function initLocalDb() {
  if (handle) return;
  const url = process.env.LOCAL_DB_URL ?? "file:../../.data/vv.db";
  handle = (await createLocalDb(url)).db;
}
export const db: Db = new Proxy({} as Db, {
  get(_t, p) {
    if (!handle) throw new Error("database not initialised");
    const v = (handle as any)[p];
    return typeof v === "function" ? v.bind(handle) : v;
  },
});
