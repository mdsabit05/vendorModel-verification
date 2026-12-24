import type { Context } from "hono";
import type { ZodType } from "zod";

export class HttpError extends Error {
  constructor(public status: 400 | 401 | 403 | 404 | 409 | 422 | 500, message: string, public details?: unknown) { super(message); }
}
export async function body<T>(c: Context, schema: ZodType<T>): Promise<T> {
  let raw: unknown;
  try { raw = await c.req.json(); } catch { throw new HttpError(400, "Invalid JSON body"); }
  const r = schema.safeParse(raw);
  if (!r.success) throw new HttpError(422, "Validation failed", r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })));
  return r.data;
}
export const uuid = (c: Context, name = "id") => {
  const v = c.req.param(name);
  if (!v || !/^[0-9a-f-]{36}$/i.test(v)) throw new HttpError(400, `Invalid ${name}`);
  return v;
};
export const intParam = (c: Context, name: string, def: number, max: number) => Math.min(max, Math.max(1, Number(c.req.query(name) ?? def) || def));
