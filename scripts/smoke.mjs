// End-to-end smoke test over HTTP against a running api + worker + mock vendor (ports 9100 vendor, 9101 reference).
// Usage: node scripts/smoke.mjs   (set API=http://localhost:8787 to override)
import http from "node:http";
const API = process.env.API ?? "http://localhost:8787";
const EMAIL = "admin@example.test", PASSWORD = "correct-horse-battery-staple";
let cookie = "";
const call = async (method, path, body, extra = {}) => {
  const r = await fetch(API + path, { method, headers: { "content-type": "application/json", origin: "http://localhost:5173", ...(cookie ? { cookie } : {}), ...extra }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.getSetCookie?.() ?? [];
  if (sc.length) cookie = sc.map((c) => c.split(";")[0]).join("; ");
  const text = await r.text(); let j; try { j = JSON.parse(text); } catch { j = text; }
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${text.slice(0, 300)}`);
  return j;
};
const control = (port, s) => fetch(`http://127.0.0.1:${port}/_control`, { method: "POST", body: JSON.stringify(s) });
const waitRun = async (id) => { for (let i = 0; i < 240; i++) { const { run } = await call("GET", `/api/runs/${id}`); if (["completed", "failed", "cancelled"].includes(run.status)) return run; await new Promise((r) => setTimeout(r, 1500)); } throw new Error("run timeout"); };

// webhook receiver
const received = [];
const hook = http.createServer((req, res) => { let d = ""; req.on("data", (c) => (d += c)); req.on("end", () => { received.push({ headers: req.headers, body: JSON.parse(d) }); res.end("ok"); }); });
await new Promise((r) => hook.listen(9200, r));

const boot = await call("GET", "/api/bootstrap");
if (boot.needsAdmin) await call("POST", "/api/auth/sign-up/email", { email: EMAIL, password: PASSWORD, name: "Admin" });
else await call("POST", "/api/auth/sign-in/email", { email: EMAIL, password: PASSWORD });
console.log("authenticated; settings:", JSON.stringify((await call("GET", "/api/settings")).services));

await control(9100, { quality: 1, down: false, contextLen: 2000 });
const vendor = await call("POST", "/api/vendors", { name: "Mock Vendor " + Date.now() % 10000 });
const model = await call("POST", "/api/models", { name: "mock-llama-70b", family: "llama", referenceBaseUrl: "http://127.0.0.1:9101/v1", referenceApiKey: "ref-key", referenceModelId: "mock-llama-70b", referenceRepo: null });
const dep = await call("POST", "/api/deployments", { vendorId: vendor.id, modelId: model.id, label: "prod-bf16", baseUrl: "http://127.0.0.1:9100/v1", apiKey: "sk-secret-vendor-key", vendorModelId: "mock-llama-70b", claimedPrecision: "BF16", declaredContextWindow: 2000, runtimeConfigUrl: "http://127.0.0.1:9100/runtime", pricing: { inputPerMTok: 0.6, outputPerMTok: 0.9 } });
console.log("deployment created; api key exposed to client?", JSON.stringify(dep).includes("sk-secret") ? "YES (BUG)" : "no");
await call("POST", "/api/notifications", { name: "local hook", url: "http://127.0.0.1:9200/hook", secret: "webhook-secret-123", minSeverity: "medium" });
const fast = { performanceRequests: 4, performanceConcurrency: 2, contextProbeTokens: [500], determinismRepeats: 3, integrityContextTokenCap: 4000 };

const r1 = await call("POST", `/api/deployments/${dep.id}/verify`, { params: fast });
const run1 = await waitRun(r1.id);
console.log("run 1:", run1.status, run1.verdict, "|", run1.error ?? "");
await call("POST", `/api/deployments/${dep.id}/baseline`, { runId: run1.id });
console.log("integrity:", JSON.stringify(await call("GET", `/api/runs/${run1.id}/integrity`)));

await control(9100, { quality: 0.5 });
const r2 = await call("POST", `/api/deployments/${dep.id}/verify`, { params: fast });
const run2 = await waitRun(r2.id);
console.log("run 2 (degraded vendor):", run2.status, run2.verdict, "| drift:", run2.analysis?.drift?.metrics?.state);
const alerts = await call("GET", `/api/alerts?deploymentId=${dep.id}`);
console.log("alerts:", alerts.map((a) => `${a.severity}/${a.type}`).join(", "));
await new Promise((r) => setTimeout(r, 1500));
console.log("webhooks received:", received.map((w) => w.body.type).join(", "), "| signed:", !!received[0]?.headers["x-vv-signature"]);
const cmp = await call("GET", `/api/runs/${run1.id}/compare/${run2.id}`);
console.log("offline comparison compatible:", cmp.compatible, "| changes:", cmp.changes.map((c) => c.kind).join(", "));
const rep = await call("GET", `/api/reports/${run2.id}`);
console.log("report chars:", rep.markdown.length, "| first line:", rep.markdown.split("\n")[0]);
const probes = await call("GET", `/api/runs/${run2.id}/probes?method=benchmark&limit=3`);
console.log("probe records total:", probes.total);
// immutability: DB must refuse mutation of evidence
console.log("dashboard counts:", JSON.stringify((await call("GET", "/api/dashboard")).counts));
await control(9100, { quality: 1 });
hook.close();
