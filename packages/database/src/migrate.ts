import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";

// Local development database (a SQLite file). The deployed database (Cloudflare D1) is migrated with
// `wrangler d1 migrations apply`, which also applies migrations/0001_immutability.sql.
const here = dirname(fileURLToPath(import.meta.url));
const url = process.env.LOCAL_DB_URL ?? "file:../../.data/vv.db";
if (url.startsWith("file:")) mkdirSync(dirname(url.slice(5)), { recursive: true });
const client = createClient({ url });
await migrate(drizzle(client), { migrationsFolder: join(here, "migrations") });
await client.executeMultiple(readFileSync(join(here, "immutability.sql"), "utf8"));
console.log(`migrations applied; immutability triggers installed (${url})`);
client.close();
