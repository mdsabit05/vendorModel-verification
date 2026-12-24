import { Worker } from "bullmq";
import { QUEUE_NAME, makeRedis, queue } from "./queueNode";
import type { JobData } from "./queue";
import { useNodeQueue } from "./queueNode";
useNodeQueue();
await initLocalDb();
import { initLocalDb } from "../lib/db";
import { executeRun, runCaptureReference, scheduleTick } from "../services/runs";

const controllers = new Map<string, AbortController>();

const worker = new Worker<JobData>(QUEUE_NAME, async (job) => {
  const d = job.data;
  if (d.kind === "run") {
    const ac = new AbortController(); controllers.set(d.runId, ac);
    try { await executeRun(d.runId, ac.signal); } finally { controllers.delete(d.runId); }
  } else if (d.kind === "capture-reference") await runCaptureReference(d.modelId, d.suiteKey, d.label);
  else if (d.kind === "schedule-tick") { const n = await scheduleTick(); if (n) console.log(`scheduler: started ${n} monitoring run(s)`); }
}, { connection: makeRedis(), concurrency: 2 });

worker.on("failed", (job, err) => console.error(`job ${job?.id} failed:`, err.message));
worker.on("completed", (job) => console.log(`job ${job.id} completed`));
await queue().upsertJobScheduler("monitoring-tick", { every: 60_000 }, { name: "tick", data: { kind: "schedule-tick" } satisfies JobData });
console.log("verification worker started (concurrency 2, scheduler tick every 60s)");
process.on("SIGTERM", async () => { await worker.close(); process.exit(0); });
