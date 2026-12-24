import { METHOD_LABELS, describeConfig, type Method } from "@vv/shared-types";

const LABEL_TO_METHOD = Object.fromEntries(Object.entries(METHOD_LABELS).map(([k, v]) => [v, k as Method])) as Record<string, Method>;
const OLD_CONFIG = /- Suite: `([^`]+)` v([\d.]+)\n- Methods: ([^\n]+)\n- Parameters: temperature ([\d.]+), seed (none|\d+), max tokens (\d+), samples\/item (\d+)/;

/**
 * Reports are stored as files (evidence) and never rewritten, so reports generated before the wording was simplified are
 * adjusted when served: digests are dropped (still available on the run page and via "Verify evidence") and the
 * configuration section is shown in plain language.
 */
export function readableReport(markdown: string): string {
  return markdown
    .split("\n")
    .filter((l) => !/^- (Plan|Config|Evidence) digest:/.test(l))
    .join("\n")
    .replace(/ \(digest `[0-9a-f]+`\)/g, "")
    .replace(/ · evidence `[0-9a-f-]{36}`/g, "")
    .replace(/ are preserved in the evidence artifact \(sha256 `[0-9a-f]+`\)\./g, " are preserved as evidence for this run.")
    .replace(OLD_CONFIG, (_m, key, version, methods, temp, seed, maxTokens, samples) =>
      describeConfig({
        suiteKey: key, suiteVersion: version,
        methods: String(methods).split(", ").map((x) => LABEL_TO_METHOD[x.replace(/ v[\d.]+$/, "")]).filter((m): m is Method => !!m),
        temperature: Number(temp), seed: seed === "none" ? null : Number(seed), maxTokens: Number(maxTokens), samplesPerItem: Number(samples),
      }).join("\n"));
}
