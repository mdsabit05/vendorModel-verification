import { resolve } from "node:path";
import { z } from "zod";

const schema = z.object({
  /** "1" = few-request profile (Cloudflare Free plan: 50 outgoing requests per job). */
  VV_LITE: z.string().optional(),
  LOCAL_DB_URL: z.string().default("file:../../.data/vv.db"),
  REDIS_URL: z.string().default("redis://localhost:6391"),
  API_PORT: z.coerce.number().default(8787),
  WEB_ORIGIN: z.string().default("http://localhost:5173"),
  BETTER_AUTH_SECRET: z.string().min(32, "BETTER_AUTH_SECRET must be at least 32 chars"),
  BETTER_AUTH_URL: z.string().default("http://localhost:8787"),
  CREDENTIAL_ENCRYPTION_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/, "CREDENTIAL_ENCRYPTION_KEY must be 64 hex chars (32 bytes)"),
  STORAGE_DIR: z.string().default("./storage"),
  BENCHMARKS_DIR: z.string().default("./benchmarks"),
  ALERTS_API_TOKEN: z.string().min(16).optional(),
  JUDGE_BASE_URL: z.string().optional(), JUDGE_API_KEY: z.string().optional(), JUDGE_MODEL: z.string().optional(),
  EMBEDDING_BASE_URL: z.string().optional(), EMBEDDING_API_KEY: z.string().optional(), EMBEDDING_MODEL: z.string().optional(),
});

const parsed = schema.safeParse(Object.fromEntries(Object.entries(process.env).map(([k, v]) => [k, v === "" ? undefined : v])));
if (!parsed.success) {
  console.error("Invalid environment:\n" + parsed.error.issues.map((i) => ` - ${i.path.join(".")}: ${i.message}`).join("\n"));
  process.exit(1);
}
const root = resolve(process.cwd(), "../..");
const abs = (p: string) => (p.startsWith("/") || /^[A-Za-z]:/.test(p) ? p : resolve(root, p));
export const env = { ...parsed.data, STORAGE_DIR: abs(parsed.data.STORAGE_DIR), BENCHMARKS_DIR: abs(parsed.data.BENCHMARKS_DIR) };
