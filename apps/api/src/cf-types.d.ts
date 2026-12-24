declare module "cloudflare:workers" {
  export const env: unknown;
  export function waitUntil(p: Promise<unknown>): void;
}
