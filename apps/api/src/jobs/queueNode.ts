import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { env } from "../config/env";
import { setQueueBackend, type JobData } from "./queue";

export const QUEUE_NAME = "verification";
export const makeRedis = () => new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });

let q: Queue | null = null;
export function queue() {
  return (q ??= new Queue(QUEUE_NAME, { connection: makeRedis(), defaultJobOptions: { attempts: 1, removeOnComplete: 500, removeOnFail: 500 } }));
}
export function useNodeQueue() {
  setQueueBackend({
    async send(d: JobData, jobId?: string) { await queue().add(d.kind === "run" ? "run" : d.kind === "capture-reference" ? "capture" : "tick", d, jobId ? { jobId } : undefined); },
    async healthy() {
      const r = makeRedis(); r.on("error", () => {});
      try { return await Promise.race([r.ping().then(() => true), new Promise<boolean>((res) => setTimeout(() => res(false), 1500))]); }
      catch { return false; } finally { r.disconnect(); }
    },
  });
}
