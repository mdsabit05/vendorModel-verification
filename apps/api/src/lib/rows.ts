/**
 * Raw SQL returns SQLite's storage types. Turn them back into what the web app expects: *_at columns (epoch ms) become
 * ISO strings, JSON columns are parsed, and 0/1 flags become booleans.
 */
export function norm<T = any>(rows: any[], opts: { json?: string[]; bool?: string[] } = {}): T[] {
  return rows.map((r) => {
    const o: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(r)) {
      if (/_at$/.test(k) && typeof v === "number") o[k] = new Date(v).toISOString();
      else if (opts.json?.includes(k) && typeof v === "string") { try { o[k] = JSON.parse(v); } catch { o[k] = v; } }
      else if (opts.bool?.includes(k)) o[k] = !!v;
      else o[k] = v;
    }
    return o as T;
  });
}
