import { createHash } from "node:crypto";

/** Deterministic JSON: sorted keys, undefined dropped. Basis of every digest in the system. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}
function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(o)
        .filter((k) => o[k] !== undefined)
        .sort()
        .map((k) => [k, sortKeys(o[k])]),
    );
  }
  return v;
}
export function sha256(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}
export function digestOf(value: unknown): string {
  return sha256(canonicalJson(value));
}
