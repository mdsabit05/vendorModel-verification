import { serve } from "@hono/node-server";
import { env } from "./config/env";
import { initLocalDb } from "./lib/db";
import { useNodeQueue } from "./jobs/queueNode";
import { app } from "./app";

await initLocalDb();
useNodeQueue();
serve({ fetch: app.fetch, port: env.API_PORT }, (i) => console.log(`api listening on http://localhost:${i.port}`));
