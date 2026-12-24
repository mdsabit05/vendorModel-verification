import "./cfEnv";
import { env as cf, waitUntil } from "cloudflare:workers";
import { app } from "./app";
import { createD1Db } from "@vv/database";
import { setDb } from "./lib/db";
import { b2Storage, r2Storage, setStorage } from "./lib/storage";
import { registerSuites } from "./lib/suites";
import { setQueueBackend, type JobData } from "./jobs/queue";
import { executeRun, runCaptureReference, scheduleTick } from "./services/runs";
import core from "../../../benchmarks/test-suites/core.json";

const e = cf as Record<string, any>;
setDb(createD1Db(e.DB));
// Files live in Backblaze B2 (S3 API) when configured, otherwise in an R2 bucket.
if (process.env.B2_BUCKET) {
  const t = (v?: string) => (v ?? "").trim().replace(/^["']|["']$/g, "");
  setStorage(b2Storage({ endpoint: t(process.env.B2_ENDPOINT), bucket: t(process.env.B2_BUCKET), keyId: t(process.env.B2_KEY_ID), appKey: t(process.env.B2_APP_KEY) }));
}
else setStorage(r2Storage(e.EVIDENCE));
registerSuites({ core });
setQueueBackend({
  async send(d: JobData) { await e.JOBS.send(d, { contentType: "json" }); },
  async healthy() { return !!e.JOBS; },
});

async function handle(d: JobData) {
  if (d.kind === "run") await executeRun(d.runId);
  else if (d.kind === "capture-reference") await runCaptureReference(d.modelId, d.suiteKey, d.label);
  else if (d.kind === "schedule-tick") { const n = await scheduleTick(); if (n) console.log(`scheduler: started ${n} monitoring run(s)`); }
}

export default {
  fetch: (req: Request) => app.fetch(req),
  // Cloudflare Queue consumer: one verification (or reference capture) per message.
  async queue(batch: { messages: { body: JobData; ack(): void }[] }) {
    for (const m of batch.messages) {
      try { await handle(m.body); } catch (err: any) { console.error("job failed:", err?.message ?? err); }
      m.ack(); // executeRun records its own failure state; never retry a paid vendor run automatically
    }
  },
  // Cron trigger (every minute): start due monitoring runs.
  scheduled: (_ev: unknown) => { waitUntil(handle({ kind: "schedule-tick" }).catch((err: unknown) => console.error(err))); },
};
