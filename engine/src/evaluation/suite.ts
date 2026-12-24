import { readFileSync } from "node:fs";
import { join } from "node:path";
import { digestOf } from "../core/canonical";
import type { Suite } from "../core/types";

export function suiteFromRaw(raw: any): Suite {
  return { key: raw.key, version: raw.version, title: raw.title, probeVersions: raw.probeVersions, items: raw.items, digest: digestOf(raw) };
}

export function loadSuite(benchmarksDir: string, key: string): Suite {
  const raw = JSON.parse(readFileSync(join(benchmarksDir, "test-suites", `${key}.json`), "utf8"));
  const digest = digestOf(raw);
  return { key: raw.key, version: raw.version, title: raw.title, probeVersions: raw.probeVersions, items: raw.items, digest };
}
