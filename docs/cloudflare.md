# Deploying to Cloudflare

Everything runs on Cloudflare, with no external services. One Worker serves the React app (static assets), the API
(`/api/*`), the job consumer and a once-a-minute scheduler.

| Part | Cloudflare service |
|---|---|
| Web app + API | Worker `vendor-verification` (`apps/api/wrangler.jsonc`) |
| Database | D1 `vv-db` (SQLite) |
| Reports + evidence files | Backblaze B2 bucket (S3 API); an R2 bucket also works |
| Verification jobs | Queue `vv-jobs` (consumer = the same Worker) |
| Monitoring schedule | Cron trigger (every minute) |

Run these from `apps/api`. You only need a Cloudflare account (the Workers Paid plan is required for Queues).

## 1. One-time setup

```bash
npx wrangler login                       # opens the browser; you sign in
npx wrangler queues create vv-jobs
npx wrangler d1 create vv-db             # prints a database_id
```

### Backblaze B2 (file storage)

In Backblaze: create a **private** bucket, and an Application Key limited to that bucket (read + write + delete). Note the
bucket name, the S3 endpoint shown on the bucket page (like `s3.us-west-004.backblazeb2.com`), the keyID and the application key.
Put the bucket name and endpoint into `vars.B2_BUCKET` / `vars.B2_ENDPOINT` in `wrangler.jsonc`.

Put the printed `database_id` into `wrangler.jsonc` (`REPLACE_WITH_D1_ID`).

## 2. Create the tables

```bash
npx wrangler d1 migrations apply vv-db --remote
```

This applies the schema and the append-only triggers (`0001_immutability.sql`).

## 3. Secrets

```bash
npx wrangler secret put BETTER_AUTH_SECRET          # 32+ random characters
npx wrangler secret put CREDENTIAL_ENCRYPTION_KEY   # exactly 64 hex characters
npx wrangler secret put B2_KEY_ID
npx wrangler secret put B2_APP_KEY
# optional: ALERTS_API_TOKEN, JUDGE_BASE_URL / JUDGE_API_KEY / JUDGE_MODEL
```

Use NEW values for production. If `CREDENTIAL_ENCRYPTION_KEY` changes later, stored vendor API keys can no longer be
decrypted.

## 4. Build and deploy

```bash
pnpm --filter @vv/web exec vite build
npx wrangler deploy
```

The first deploy prints the URL (`https://vendor-verification.<you>.workers.dev`). Put it into `vars.BETTER_AUTH_URL`
and `vars.WEB_ORIGIN` in `wrangler.jsonc` and deploy again. Open the URL and create the first account: it becomes the
administrator. Everyone who signs up later is a viewer.

## Local development

Development still runs on Node with a local SQLite file (`.data/vv.db`) and Redis for the job queue:
`docker compose up -d` (Redis), `pnpm db:migrate`, `pnpm dev:api`, `pnpm dev:worker`, `pnpm dev:web`.

## Limits to know about

- **Code-writing questions are not scored.** Workers cannot run model-written code, so those suite items are reported
  as "not scored" (they count neither for nor against the model).
- A verification run must finish inside one queue invocation (15 minutes). Normal runs are well within this.
- D1 limits rows to about 2 MB. A probe record larger than ~900 KB is stored in the database in shortened form; the
  complete record is always in the evidence file in R2.
- The deployed database starts empty; data from a local database does not carry over.
