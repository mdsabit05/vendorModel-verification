import type { Finding, Severity } from "@vv/shared-types";
import { digestOf } from "../../core/canonical";
import { newId } from "../../core/ids";
import { byMethod, isOk, type CollectCtx, type MethodAnalysis, type ProbeRecord, type Verifier } from "../../core/types";
import { chatProbe, messagesOf, parseChat, toRecord } from "../../transport/chat";
import { haystack } from "../performance";

/**
 * Catalogue entries can carry live leaderboard/usage statistics (e.g. OpenRouter "benchmarks" Elo and rank). Those move
 * constantly and say nothing about how the deployment is configured, so they never count as a configuration change.
 */
const VOLATILE_CATALOGUE = /^(created|object|benchmarks|stats|statistics|rankings?|popularity|usage|tokens_served)$/i;
export const stableCatalogue = (e: unknown) => (e && typeof e === "object" ? Object.fromEntries(Object.entries(e as Record<string, unknown>).filter(([k]) => !VOLATILE_CATALOGUE.test(k))) : null);

export const INTEGRITY_VERSION = "1.0.0";
const mk = (probe: string, itemId?: string, data?: unknown) => ({ method: "integrity" as const, probe, probeVersion: INTEGRITY_VERSION, itemId, role: "target" as const, data });

const WEATHER_TOOL = { type: "function", function: { name: "get_weather", description: "Get weather for a city", parameters: { type: "object", properties: { city: { type: "string" } }, required: ["city"] } } };

export const integrityVerifier: Verifier = {
  method: "integrity",
  version: INTEGRITY_VERSION,
  async collect(ctx: CollectCtx) {
    const { transport, model } = ctx.target;
    const p = ctx.plan.params;
    const t = p.requestTimeoutMs;
    const base = { model, temperature: 0 };
    ctx.progress("integrity: catalogue + identity");
    const startedAt = new Date().toISOString();
    ctx.record(toRecord(mk("catalogue"), { method: "GET", path: "/models" }, await transport.request({ path: "/models", retries: 1, timeoutMs: t }), startedAt));
    ctx.record(await chatProbe(transport, mk("identity"), { ...base, messages: messagesOf("Reply with the single word: ok"), max_tokens: 8 }, { timeoutMs: t }));

    ctx.progress("integrity: API surface");
    ctx.record(await chatProbe(transport, mk("param", "logprobs"), { ...base, messages: messagesOf("Say hi"), max_tokens: 2, logprobs: true, top_logprobs: 2 }, { timeoutMs: t, retries: 0 }));
    ctx.record(await chatProbe(transport, mk("param", "seed"), { ...base, messages: messagesOf("Say hi"), max_tokens: 2, seed: 7 }, { timeoutMs: t, retries: 0 }));
    ctx.record(await chatProbe(transport, mk("param", "stop"), { ...base, messages: messagesOf("Count from 1 to 8 as digits separated by spaces, nothing else."), max_tokens: 40, stop: ["4"] }, { timeoutMs: t, retries: 0 }));
    ctx.record(await chatProbe(transport, mk("param", "max_tokens"), { ...base, messages: messagesOf("Write a long essay about rivers."), max_tokens: 5 }, { timeoutMs: t, retries: 0 }));
    ctx.record(await chatProbe(transport, mk("param", "response_format"), { ...base, messages: messagesOf("Return a JSON object with key ok set to true."), max_tokens: 40, response_format: { type: "json_object" } }, { timeoutMs: t, retries: 0 }));
    ctx.record(await chatProbe(transport, mk("param", "stream"), { ...base, messages: messagesOf("Say hi"), max_tokens: 4 }, { timeoutMs: t, retries: 0, stream: true }));
    ctx.record(await chatProbe(transport, mk("tool-call"), { ...base, messages: messagesOf("What is the weather in Paris?"), max_tokens: 100, tools: [WEATHER_TOOL], tool_choice: "auto" }, { timeoutMs: t, retries: 0 }));

    const declared = ctx.plan.target.declaredContextWindow;
    if (declared && !p.lite) {
      ctx.progress("integrity: context window");
      const near = Math.floor(declared * 0.9), over = Math.ceil(declared * 1.15);
      const cap = p.integrityContextTokenCap;
      const skip = (id: string, reason: string) => ctx.record({ id: newId(), ...mk("context-window", id, { skipped: true, reason }), source: "live", startedAt: new Date().toISOString(), request: null, response: null, latencyMs: null, attempts: 1, error: null });
      if (near <= cap) {
        const h = haystack(near, "amber-falcon");
        ctx.record(await chatProbe(transport, mk("context-window", "near-limit", { approxTokens: near }), { ...base, messages: [{ role: "user", content: h.text + h.question }], max_tokens: 16 }, { timeoutMs: t * 2, retries: 0 }));
      } else skip("near-limit", `90% of declared window (${near} tokens) exceeds the plan's cost cap (${cap}).`);
      if (over <= cap) {
        const h = haystack(over, "amber-falcon");
        ctx.record(await chatProbe(transport, mk("context-window", "over-limit", { approxTokens: over }), { ...base, messages: [{ role: "user", content: h.text + h.question }], max_tokens: 16 }, { timeoutMs: t * 2, retries: 0 }));
      } else skip("over-limit", `115% of declared window (${over} tokens) exceeds the plan's cost cap (${cap}).`);
    }

    if (ctx.deployment.runtimeConfigUrl) {
      const st = new Date().toISOString();
      ctx.record(toRecord(mk("runtime-config"), { method: "GET", path: ctx.deployment.runtimeConfigUrl }, await transport.request({ path: "", absoluteUrl: ctx.deployment.runtimeConfigUrl, retries: 1, timeoutMs: t }), st));
    }
  },

  analyze(all, plan): MethodAnalysis {
    const recs = byMethod(all, "integrity");
    const findings: Finding[] = [];
    if (!recs.length) return { method: "integrity", version: INTEGRITY_VERSION, status: "skipped", summary: "No integrity evidence collected.", metrics: {}, findings };
    const find = (probe: string, id?: string) => recs.find((r) => r.probe === probe && (id === undefined || r.itemId === id));
    const identity = find("identity");
    if (!identity || !isOk(identity)) return { method: "integrity", version: INTEGRITY_VERSION, status: "unreachable", summary: "Endpoint did not answer the identity probe.", metrics: {}, findings: [{ id: "integrity.unreachable", severity: "critical", title: "Identity probe failed", detail: identity?.error?.message ?? "no record", evidenceRefs: identity ? [identity.id] : [] }] };

    type Check = { id: string; label: string; status: "pass" | "fail" | "warn" | "unknown"; detail: string; refs: string[] };
    const checks: Check[] = [];
    const add = (c: Check) => checks.push(c);
    const idp = parseChat((identity.response as any).body);
    const declared = plan.target.declaredModel;
    const nm = (s: string) => s.toLowerCase().replace(/^.*\//, "").replace(/[-_.:\s]/g, "");

    // 0. provider pin: through an aggregator, a named vendor is only tested if the request really was served by that provider
    if (plan.target.providerPin) {
      const served = (identity.response as any)?.body?.provider;
      const pin = plan.target.providerPin;
      const key = (x: unknown) => String(x).toLowerCase().replace(/[^a-z0-9]/g, "");
      const want = key(pin.split("/")[0]);
      if (!served) add({ id: "provider-pin", label: "Served by the pinned provider", status: "unknown", detail: `Pinned to "${pin}", but the response named no provider.`, refs: [identity.id] });
      else if (key(served).includes(want) || want.includes(key(served))) add({ id: "provider-pin", label: "Served by the pinned provider", status: "pass", detail: `Pinned to "${pin}" and served by ${served}.`, refs: [identity.id] });
      else add({ id: "provider-pin", label: "Served by the pinned provider", status: "fail", detail: `Pinned to "${pin}" but served by ${served}: this run does not measure the intended vendor.`, refs: [identity.id] });
    }

    // 1. model identity
    if (!idp.model) add({ id: "identity", label: "Returned model id", status: "unknown", detail: "Response carried no model field.", refs: [identity.id] });
    else if (idp.model === declared) add({ id: "identity", label: "Returned model id", status: "pass", detail: `Response model "${idp.model}" equals the declared id.`, refs: [identity.id] });
    else if (nm(idp.model) === nm(declared) || nm(idp.model).includes(nm(declared)) || nm(declared).includes(nm(idp.model))) add({ id: "identity", label: "Returned model id", status: "warn", detail: `Response model "${idp.model}" differs textually from declared "${declared}" (likely alias/revision suffix).`, refs: [identity.id] });
    else add({ id: "identity", label: "Returned model id", status: "fail", detail: `Response model "${idp.model}" does not match declared "${declared}".`, refs: [identity.id] });

    // 2. catalogue
    const cat = find("catalogue");
    let entry: Record<string, any> | null = null;
    if (cat && isOk(cat)) {
      const list: any[] = (cat.response!.body as any)?.data ?? (Array.isArray(cat.response!.body) ? (cat.response!.body as any[]) : []);
      entry = list.find((m) => m?.id === declared) ?? null;
      add(entry
        ? { id: "catalogue", label: "Model in vendor catalogue", status: "pass", detail: `"${declared}" listed among ${list.length} models.`, refs: [cat.id] }
        : { id: "catalogue", label: "Model in vendor catalogue", status: list.length ? "fail" : "unknown", detail: list.length ? `"${declared}" is not listed among ${list.length} catalogue models.` : "Catalogue empty or unparseable.", refs: [cat.id] });
    } else add({ id: "catalogue", label: "Model in vendor catalogue", status: "unknown", detail: `/models unavailable (${cat?.error?.message ?? "not collected"}).`, refs: cat ? [cat.id] : [] });

    const pick = (o: Record<string, any> | null, keys: string[]) => { for (const k of keys) if (o && o[k] != null) return { key: k, value: o[k] }; return null; };
    const ctxMeta = pick(entry, ["max_model_len", "context_length", "context_window", "max_context_length"]);
    if (ctxMeta && plan.target.declaredContextWindow)
      add(Number(ctxMeta.value) === plan.target.declaredContextWindow
        ? { id: "catalogue-context", label: "Catalogue context length", status: "pass", detail: `${ctxMeta.key}=${ctxMeta.value} matches declared window.`, refs: cat ? [cat.id] : [] }
        : { id: "catalogue-context", label: "Catalogue context length", status: "fail", detail: `${ctxMeta.key}=${ctxMeta.value} but declared window is ${plan.target.declaredContextWindow}.`, refs: cat ? [cat.id] : [] });
    const quantMeta = pick(entry, ["quantization", "dtype", "precision"]);
    const claimedQ = plan.target.claimedQuantMethod ?? plan.target.claimedPrecision;
    if (quantMeta && claimedQ)
      add(String(quantMeta.value).toLowerCase().includes(claimedQ.toLowerCase()) || claimedQ.toLowerCase().includes(String(quantMeta.value).toLowerCase())
        ? { id: "catalogue-quant", label: "Catalogue quantization disclosure", status: "pass", detail: `${quantMeta.key}=${quantMeta.value} agrees with claimed ${claimedQ}.`, refs: cat ? [cat.id] : [] }
        : { id: "catalogue-quant", label: "Catalogue quantization disclosure", status: "fail", detail: `Catalogue says ${quantMeta.key}=${quantMeta.value}, deployment claims ${claimedQ}.`, refs: cat ? [cat.id] : [] });
    const revMeta = pick(entry, ["revision", "checkpoint", "version", "commit"]);
    if (plan.target.claimedRevision) {
      if (revMeta) add(String(revMeta.value).startsWith(plan.target.claimedRevision.slice(0, 7)) || plan.target.claimedRevision.startsWith(String(revMeta.value).slice(0, 7))
        ? { id: "revision", label: "Checkpoint revision", status: "pass", detail: `${revMeta.key}=${revMeta.value} matches claimed revision.`, refs: cat ? [cat.id] : [] }
        : { id: "revision", label: "Checkpoint revision", status: "fail", detail: `${revMeta.key}=${revMeta.value} vs claimed ${plan.target.claimedRevision}.`, refs: cat ? [cat.id] : [] });
      else add({ id: "revision", label: "Checkpoint revision", status: "unknown", detail: "Vendor discloses no revision in its catalogue; claimed revision cannot be confirmed.", refs: [] });
    }

    // 3. API surface
    const surface: Record<string, "honored" | "accepted" | "rejected" | "error"> = {};
    const prm = (id: string) => recs.find((r) => r.probe === "param" && r.itemId === id);
    const judgeParam = (id: string, honored?: (r: ProbeRecord, p: ReturnType<typeof parseChat>) => boolean) => {
      const r = prm(id);
      if (!r) return;
      if (isOk(r)) { const hp = parseChat((r.response as any).body); surface[id] = honored ? (honored(r, hp) ? "honored" : "accepted") : "accepted"; }
      else surface[id] = r.error?.status && r.error.status >= 400 && r.error.status < 500 ? "rejected" : "error";
    };
    judgeParam("logprobs", (_r, p) => p.firstTokenTop !== null);
    judgeParam("seed");
    judgeParam("stop", (_r, p) => !p.text.includes("4") && p.text.includes("3"));
    judgeParam("max_tokens", (_r, p) => (p.usage?.completionTokens ?? 0) <= 5);
    judgeParam("response_format", (_r, p) => { try { JSON.parse(p.text.replace(/```(json)?/g, "")); return true; } catch { return false; } });
    judgeParam("stream", (r) => !!r.stream && r.stream.chunkCount > 0);
    for (const [k, v] of Object.entries(surface))
      add({ id: `param-${k}`, label: `Parameter: ${k}`, status: v === "honored" ? "pass" : v === "accepted" ? "warn" : "unknown", detail: v === "honored" ? "Accepted and behavior observed." : v === "accepted" ? "Accepted but effect not observed (may be silently ignored)." : v === "rejected" ? "Rejected with a 4xx (unsupported)." : "Request errored.", refs: prm(k) ? [prm(k)!.id] : [] });

    // 4. tool calling
    const tc = find("tool-call");
    if (tc) {
      const calls = isOk(tc) ? parseChat((tc.response as any).body).toolCalls : [];
      add(isOk(tc)
        ? calls.length && calls[0]!.name === "get_weather" ? { id: "tool-calling", label: "Tool calling", status: "pass", detail: "Emitted a well-formed get_weather call.", refs: [tc.id] } : { id: "tool-calling", label: "Tool calling", status: "warn", detail: "Accepted `tools` but produced no tool call.", refs: [tc.id] }
        : { id: "tool-calling", label: "Tool calling", status: "unknown", detail: `Request failed: ${tc.error?.message}`, refs: [tc.id] });
    }

    // 5. context window
    const near = recs.find((r) => r.probe === "context-window" && r.itemId === "near-limit"), over = recs.find((r) => r.probe === "context-window" && r.itemId === "over-limit");
    const ctxObs: Record<string, string> = {};
    for (const [nmk, r] of [["near", near], ["over", over]] as const) {
      if (!r) continue;
      if ((r.data as any)?.skipped) { ctxObs[nmk] = "skipped"; add({ id: `context-${nmk}`, label: `Context ${nmk}-limit`, status: "unknown", detail: (r.data as any).reason, refs: [] }); continue; }
      const overflow = !isOk(r) && /context|maximum|too long|too many tokens|exceed/i.test(r.error?.message ?? "");
      ctxObs[nmk] = isOk(r) ? "accepted" : overflow ? "rejected-overflow" : "error";
      if (nmk === "near") add(isOk(r) ? { id: "context-near", label: "Accepts 90% of declared window", status: "pass", detail: `Prompt of ~${(r.data as any).approxTokens} tokens accepted.`, refs: [r.id] } : { id: "context-near", label: "Accepts 90% of declared window", status: overflow ? "fail" : "unknown", detail: overflow ? `Rejected for length at ~${(r.data as any).approxTokens} tokens although the declared window is ${plan.target.declaredContextWindow}.` : `Errored: ${r.error?.message}`, refs: [r.id] });
      else add(!isOk(r) && overflow ? { id: "context-over", label: "Rejects 115% of declared window", status: "pass", detail: "Over-length prompt rejected, consistent with the declared window.", refs: [r.id] } : isOk(r) ? { id: "context-over", label: "Rejects 115% of declared window", status: "warn", detail: "Over-length prompt was accepted: actual window may be larger than declared, or input was silently truncated.", refs: [r.id] } : { id: "context-over", label: "Rejects 115% of declared window", status: "unknown", detail: `Errored: ${r.error?.message}`, refs: [r.id] });
    }

    // 6. runtime & engine disclosures
    const hdr = identity.response!.headers;
    const engine = Object.entries(hdr).filter(([k, v]) => /^(server|via|x-.*(engine|runtime|version|backend).*)$/i.test(k) || /vllm|sglang|tgi|text-generation|trt|lmdeploy|llama\.cpp/i.test(v));
    const rt = find("runtime-config");
    const runtimeCfg = rt && isOk(rt) ? (rt.response!.body as Record<string, any>) : null;
    add({ id: "runtime", label: "Runtime / engine disclosure", status: engine.length || runtimeCfg ? "pass" : "unknown", detail: engine.length || runtimeCfg ? `Disclosed: ${[...engine.map(([k, v]) => `${k}: ${v}`), runtimeCfg ? "runtime config document" : ""].filter(Boolean).join("; ")}` : "No engine or runtime disclosure observed.", refs: [identity.id, ...(rt ? [rt.id] : [])] });
    if (idp.systemFingerprint) add({ id: "fingerprint", label: "system_fingerprint", status: "pass", detail: `Reported "${idp.systemFingerprint}".`, refs: [identity.id] });

    // 7. snapshot & change vs previous
    const stable = {
      returnedModel: idp.model, catalogueEntry: entry ? stableCatalogue(entry) : null,
      surface, toolCalling: tc ? isOk(tc) : null, contextObservation: ctxObs,
      engineHeaders: Object.fromEntries(engine.filter(([k]) => !/^(date)$/i.test(k))), runtimeConfig: runtimeCfg, systemFingerprint: idp.systemFingerprint,
      claimed: { revision: plan.target.claimedRevision, precision: plan.target.claimedPrecision, method: plan.target.claimedQuantMethod, contextWindow: plan.target.declaredContextWindow },
    };
    const snapshotDigest = digestOf(stable);
    const hist = all.find((r) => r.probe === "history")?.data as any;
    const prev = hist?.previousSnapshot as { digest: string; data: Record<string, any> } | null | undefined;
    let changes: string[] = [];
    if (prev) {
      // Re-normalise the stored snapshot the same way, so snapshots saved before this filter existed still compare cleanly.
      const prevData = { ...prev.data, ...("catalogueEntry" in prev.data ? { catalogueEntry: stableCatalogue(prev.data.catalogueEntry) } : {}) };
      if (digestOf(prevData) === snapshotDigest) add({ id: "snapshot", label: "Unchanged since previous snapshot", status: "pass", detail: "Observable deployment configuration is identical to the previous snapshot.", refs: [] });
      else {
        changes = Object.keys({ ...prevData, ...stable }).filter((k) => digestOf((prevData as any)[k]) !== digestOf((stable as any)[k]));
        add({ id: "snapshot", label: "Unchanged since previous snapshot", status: "fail", detail: `Deployment configuration changed in: ${changes.join(", ")}.`, refs: [] });
      }
    } else add({ id: "snapshot", label: "Unchanged since previous snapshot", status: "unknown", detail: "No previous snapshot to compare against (first run).", refs: [] });

    for (const c of checks) {
      if (c.status === "fail" || (c.status === "warn" && !c.id.startsWith("param-"))) {
        const sev: Severity = c.status === "fail" ? (["identity", "provider-pin", "catalogue-quant", "snapshot", "revision", "catalogue-context"].includes(c.id) ? "high" : "medium") : "low";
        findings.push({ id: `integrity.${c.id}`, severity: sev, title: c.label, detail: c.detail, evidenceRefs: c.refs });
      }
    }
    const known = checks.filter((c) => c.status !== "unknown");
    const passed = checks.filter((c) => c.status === "pass").length;
    const failed = checks.filter((c) => c.status === "fail").length;
    return {
      method: "integrity", version: INTEGRITY_VERSION, status: "ok",
      summary: `${passed} consistent, ${failed} inconsistent, ${checks.length - known.length} unknown of ${checks.length} checks.`,
      metrics: { checks, passed, failed, unknown: checks.length - known.length, consistency: known.length ? passed / known.length : null, returnedModel: idp.model, snapshot: stable, snapshotDigest, changedKeys: changes, apiSurface: surface },
      findings,
      fingerprints: { deployment: snapshotDigest },
    };
  },
};
