import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { AwsClient } from "aws4fetch";
import { env } from "../config/env";

/** Where reports and evidence files live: local disk in development, an R2 bucket on Cloudflare. */
export interface Storage {
  put(path: string, text: string, opts?: { overwrite?: boolean }): Promise<void>;
  getText(path: string): Promise<string | null>;
  exists(path: string): Promise<boolean>;
  remove(path: string): Promise<void>;
}

const fsStorage: Storage = {
  async put(path, text, opts) {
    const abs = resolve(env.STORAGE_DIR, path);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text, { flag: opts?.overwrite ? "w" : "wx" });
  },
  async getText(path) {
    const abs = resolve(env.STORAGE_DIR, path);
    return existsSync(abs) ? readFileSync(abs, "utf8") : null;
  },
  async exists(path) { return existsSync(resolve(env.STORAGE_DIR, path)); },
  async remove(path) {
    const abs = resolve(env.STORAGE_DIR, path);
    if (abs.startsWith(resolve(env.STORAGE_DIR) + sep)) rmSync(abs, { force: true }); // never outside the storage directory
  },
};

export function r2Storage(bucket: any): Storage {
  const key = (p: string) => p.replaceAll("\\", "/").replace(/^\/+/, "");
  return {
    async put(path, text, opts) {
      if (!opts?.overwrite && (await bucket.head(key(path)))) throw new Error(`refusing to overwrite existing object ${path}`);
      await bucket.put(key(path), text);
    },
    async getText(path) { const o = await bucket.get(key(path)); return o ? await o.text() : null; },
    async exists(path) { return !!(await bucket.head(key(path))); },
    async remove(path) { await bucket.delete(key(path)); },
  };
}

/** Backblaze B2 through its S3-compatible API. endpoint like "s3.us-west-004.backblazeb2.com". */
export function b2Storage(c: { endpoint: string; bucket: string; keyId: string; appKey: string }): Storage {
  const aws = new AwsClient({ accessKeyId: c.keyId, secretAccessKey: c.appKey, service: "s3", region: c.endpoint.split(".")[1] ?? "us-west-004" });
  const url = (p: string) => `https://${c.endpoint}/${c.bucket}/${p.replaceAll("\\", "/").replace(/^\/+/, "").split("/").map(encodeURIComponent).join("/")}`;
  const head = async (p: string) => { const r = await aws.fetch(url(p), { method: "HEAD" }); if (r.status === 404) return false; if (!r.ok) throw new Error(`B2 HEAD ${p}: ${r.status}`); return true; };
  return {
    async put(path, text, opts) {
      // Evidence paths contain a random UUID, so no existence check (one fewer outgoing request: Cloudflare Free allows 50 per job).
      const r = await aws.fetch(url(path), { method: "PUT", body: text, headers: { "content-type": "text/plain; charset=utf-8" } });
      if (!r.ok) throw new Error(`B2 PUT ${path}: ${r.status} ${(await r.text()).slice(0, 200)}`);
    },
    async getText(path) {
      const r = await aws.fetch(url(path));
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`B2 GET ${path}: ${r.status}`);
      return r.text();
    },
    exists: head,
    async remove(path) {
      const r = await aws.fetch(url(path), { method: "DELETE" });
      if (!r.ok && r.status !== 404) throw new Error(`B2 DELETE ${path}: ${r.status}`);
    },
  };
}

let current: Storage = fsStorage;
export const setStorage = (s: Storage) => { current = s; };
export const storage = () => current;
