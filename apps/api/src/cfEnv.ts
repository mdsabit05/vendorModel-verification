// Must be the FIRST import of the Worker entry: it runs before config/env.ts reads process.env.
import { env as cf } from "cloudflare:workers";

void cf;
(globalThis as any).__VV_NO_CODE_EXEC = true; // no child processes / eval on Workers: code-execution items are left unscored
