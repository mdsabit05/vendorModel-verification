export type JobData =
  | { kind: "run"; runId: string }
  | { kind: "capture-reference"; modelId: string; suiteKey: string; label: string }
  | { kind: "schedule-tick" };

/** Job queue seam: BullMQ/Redis in Node (jobs/queue.node.ts), Cloudflare Queues on Workers. */
export interface QueueBackend {
  send(d: JobData, jobId?: string): Promise<void>;
  healthy(): Promise<boolean>;
}
let backend: QueueBackend | null = null;
export const setQueueBackend = (b: QueueBackend) => { backend = b; };
const need = () => { if (!backend) throw new Error("no queue backend registered"); return backend; };

export const enqueueJob = (d: JobData, jobId?: string) => need().send(d, jobId);
export const enqueueRun = (runId: string) => enqueueJob({ kind: "run", runId }, `run-${runId}`);
export const queueHealthy = () => need().healthy();
