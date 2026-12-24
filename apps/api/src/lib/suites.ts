import { loadSuite, suiteFromRaw, type Suite } from "@vv/engine";
import { env } from "../config/env";

/** Suites bundled into the deployment (Cloudflare has no benchmarks directory); otherwise read from disk. */
const bundled = new Map<string, unknown>();
export const registerSuites = (suites: Record<string, unknown>) => { for (const [k, v] of Object.entries(suites)) bundled.set(k, v); };
export const getSuite = (key: string): Suite => (bundled.has(key) ? suiteFromRaw(bundled.get(key)) : loadSuite(env.BENCHMARKS_DIR, key));
export const bundledSuiteKeys = () => [...bundled.keys()];
