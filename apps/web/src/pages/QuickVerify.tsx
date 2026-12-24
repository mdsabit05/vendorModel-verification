import { Play } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { PageHead } from "@/layouts/AppLayout";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/form";
import { useGet, usePost } from "@/services/api";

const PRECISIONS = ["", "BF16", "FP16", "FP8", "INT8", "INT4", "GPTQ", "AWQ", "GGUF"];
const NEW = "__new__";
const n = (v: string) => v.trim() || null;

/** Vendor + model + deployment + verification run in one form. */
export default function QuickVerify() {
  const nav = useNavigate();
  const { data: vendors } = useGet<any[]>("/api/vendors");
  const { data: models } = useGet<any[]>("/api/models");
  const post = usePost();
  const [vendorId, setVendorId] = useState(""), [vendorName, setVendorName] = useState("");
  const [modelId, setModelId] = useState(""), [modelName, setModelName] = useState("");
  const [f, setF] = useState({ baseUrl: "", apiKey: "", vendorModelId: "", label: "production", claimedPrecision: "", claimedRevision: "", refRepo: "", refBaseUrl: "", refModelId: "", refKey: "", pin: "", refPin: "", interval: "", quant: "", ctx: "", inPrice: "", outPrice: "" });
  const [found, setFound] = useState<any>(null), [finding, setFinding] = useState(false), [showMore, setShowMore] = useState(false);
  const [step, setStep] = useState("");
  const [err, setErr] = useState("");
  const set = (k: keyof typeof f) => (e: any) => setF({ ...f, [k]: e.target.value });
  const newVendor = vendorId === NEW || (!!vendors && !vendors.length);
  const newModel = modelId === NEW || (!!models && !models.length);

  const vendorLabel = () => (newVendor ? vendorName : vendors?.find((v) => v.id === vendorId)?.name ?? "");
  const modelLabel = () => (newModel ? modelName : models?.find((m) => m.id === modelId)?.name ?? "");
  const apply = (m: any, base: string) => {
    setF((p) => ({ ...p, baseUrl: base, vendorModelId: m.vendorModelId, claimedPrecision: m.precision ?? p.claimedPrecision, quant: m.quantization && !m.precision ? m.quantization : p.quant, ctx: m.contextWindow ? String(m.contextWindow) : p.ctx, inPrice: m.pricing ? String(m.pricing.inputPerMTok) : p.inPrice, outPrice: m.pricing ? String(m.pricing.outputPerMTok) : p.outPrice }));
    setShowMore(true);
  };
  const autofill = async () => {
    setErr(""); setFound(null); setFinding(true);
    try {
      const r = await post.mutateAsync({ path: "/api/discover", body: { vendor: vendorLabel(), model: f.vendorModelId || modelLabel(), baseUrl: f.baseUrl, apiKey: f.apiKey } });
      setFound(r);
      if (r.match) apply(r.match, r.baseUrl); else setF((p) => ({ ...p, baseUrl: r.baseUrl }));
    } catch (e2) { setErr((e2 as Error).message); }
    setFinding(false);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    try {
      let vId = vendorId, mId = modelId;
      if (newVendor) { setStep("Registering vendor…"); vId = (await post.mutateAsync({ path: "/api/vendors", body: { name: vendorName } })).id; }
      if (newModel) {
        setStep("Registering model…");
        mId = (await post.mutateAsync({ path: "/api/models", body: { name: modelName, referenceRepo: n(f.refRepo), referenceBaseUrl: n(f.refBaseUrl), referenceModelId: n(f.refModelId), referenceApiKey: n(f.refKey), referenceProviderPin: n(f.refPin) } })).id;
      }
      setStep("Adding deployment…");
      const dep = await post.mutateAsync({ path: "/api/deployments", body: {
        vendorId: vId, modelId: mId, label: f.label || "production", baseUrl: f.baseUrl, apiKey: f.apiKey, vendorModelId: f.vendorModelId,
        claimedPrecision: n(f.claimedPrecision), claimedRevision: n(f.claimedRevision), claimedQuantMethod: n(f.quant), providerPin: n(f.pin),
        declaredContextWindow: f.ctx ? Number(f.ctx) : null, pricing: f.inPrice && f.outPrice ? { inputPerMTok: Number(f.inPrice), outputPerMTok: Number(f.outPrice) } : null,
        monitoringEnabled: !!f.interval, monitoringIntervalMinutes: f.interval ? Number(f.interval) : null } });
      setStep("Starting verification…");
      const run = await post.mutateAsync({ path: `/api/deployments/${dep.id}/verify`, body: {} });
      nav(`/runs/${run.id}`);
    } catch (e2) { setErr((e2 as Error).message); setStep(""); }
  };

  const busy = !!step;
  return (
    <>
      <PageHead title="Quick verify" sub="Register the vendor and model if they're new, add the endpoint, and start a verification run — all in one step." />
      <form onSubmit={submit}>
        <Card><CardBody className="grid grid-cols-2 gap-4">
          {!!vendors?.length && <Field label="Vendor">
            {<Select required value={vendorId} onChange={(e) => setVendorId(e.target.value)}><option value="">Select…</option>{vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}<option value={NEW}>+ New vendor…</option></Select>}
          </Field>}
          {newVendor && <Field label="New vendor name"><Input required value={vendorName} onChange={(e) => setVendorName(e.target.value)} placeholder="Together AI" /></Field>}
          {!!models?.length && <Field label="Model">
            {<Select required value={modelId} onChange={(e) => setModelId(e.target.value)}><option value="">Select…</option>{models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}<option value={NEW}>+ New model…</option></Select>}
          </Field>}
          {newModel && <Field label="New model name"><Input required value={modelName} onChange={(e) => setModelName(e.target.value)} placeholder="Llama-3.3-70B-Instruct" /></Field>}
          <Field label="API base URL" hint="OpenAI-compatible, ending in /v1. For known vendors (OpenRouter, Together, Fireworks, Groq…) Auto-fill can fill it." className="col-span-2"><Input type="url" required value={f.baseUrl} onChange={set("baseUrl")} placeholder="https://api.vendor.com/v1" /></Field>
          <Field label="API key" hint="Encrypted at rest. Never returned to the browser."><Input type="password" name="vendor-api-key" required autoComplete="new-password" value={f.apiKey} onChange={set("apiKey")} /></Field>
          <Field label="Model id at vendor"><Input required autoComplete="off" name="vendor-model-id" value={f.vendorModelId} onChange={set("vendorModelId")} placeholder="meta-llama/Llama-3.3-70B-Instruct" /></Field>
          <div className="col-span-2 flex items-center justify-between gap-4 rounded-md border border-line p-3 text-xs text-ink-2">
            <span>Enter vendor, model and API key, then let the app read the vendor's model list to fill the endpoint, context window, pricing and claimed precision.</span>
            <Button type="button" disabled={finding || busy || !f.apiKey || !(f.vendorModelId || modelLabel())} onClick={autofill}>{finding ? "Looking up…" : "Auto-fill from vendor"}</Button>
          </div>
          {found && <div className="col-span-2 rounded-md border border-line p-3 text-xs text-ink-2">
            {found.match
              ? <>Found <b className="mono text-ink">{found.match.vendorModelId}</b> among {found.totalModels} models. {[found.match.contextWindow && `context ${found.match.contextWindow.toLocaleString()}`, found.match.pricing && `$${found.match.pricing.inputPerMTok} in / $${found.match.pricing.outputPerMTok} out per M tok`, found.match.quantization && `quantization ${found.match.quantization}`].filter(Boolean).join(" · ") || "The vendor did not publish context, pricing or precision. Fill those in by hand if you know them."}</>
              : <>No model matching that name among {found.totalModels} models.</>}
            {found.candidates.length > 1 && <div className="mt-2 flex items-center gap-2"><span>Other matches:</span>
              <Select value="" onChange={(e) => { const m = found.candidates.find((c: any) => c.vendorModelId === e.target.value); if (m) { apply(m, found.baseUrl); setFound({ ...found, match: m }); } }}><option value="">Choose…</option>{found.candidates.map((c: any) => <option key={c.vendorModelId} value={c.vendorModelId}>{c.vendorModelId}</option>)}</Select></div>}
          </div>}
          <details open={showMore} onToggle={(e) => setShowMore((e.target as HTMLDetailsElement).open)} className="col-span-2 rounded-md border border-line p-3 text-xs text-ink-2">
            <summary className="cursor-pointer select-none text-ink">Optional details</summary>
            <div className="mt-4 grid grid-cols-2 gap-4">
              <Field label="Provider to test (OpenRouter pin)" hint="Only for aggregators such as OpenRouter. Name one provider (the tag from the model's endpoint list on OpenRouter, e.g. featherless/fp8) so every request goes to that vendor and never to another." className="col-span-2"><Input value={f.pin} onChange={set("pin")} placeholder="featherless/fp8" /></Field>
              <Field label="Deployment label"><Input value={f.label} onChange={set("label")} /></Field>
              <Field label="Claimed precision"><Select value={f.claimedPrecision} onChange={set("claimedPrecision")}>{PRECISIONS.map((p) => <option key={p} value={p}>{p || "not declared"}</option>)}</Select></Field>
              <Field label="Claimed revision"><Input value={f.claimedRevision} onChange={set("claimedRevision")} /></Field>
              <Field label="Quantization method (if stated)"><Input value={f.quant} onChange={set("quant")} /></Field>
              <Field label="Context window (tokens)"><Input type="number" min={1} value={f.ctx} onChange={set("ctx")} /></Field>
              <Field label="Price in ($/M tok)"><Input type="number" step="any" value={f.inPrice} onChange={set("inPrice")} /></Field>
              <Field label="Price out ($/M tok)"><Input type="number" step="any" value={f.outPrice} onChange={set("outPrice")} /></Field>
              <Field label="Scheduled monitoring (minutes)" hint="Empty = manual only; minimum 15"><Input type="number" min={15} value={f.interval} onChange={set("interval")} /></Field>
              {newModel && <>
                <Field label="Reference repository"><Input value={f.refRepo} onChange={set("refRepo")} placeholder="meta-llama/Llama-3.3-70B-Instruct" /></Field>
                <Field label="Reference endpoint URL" hint="Trusted official deployment, if you have one"><Input type="url" value={f.refBaseUrl} onChange={set("refBaseUrl")} /></Field>
                <Field label="Reference model id"><Input autoComplete="off" value={f.refModelId} onChange={set("refModelId")} /></Field>
                <Field label="Reference provider pin" hint="Only if the reference is on OpenRouter: the provider tag to pin it to (e.g. open-inference/bf16). Use the free variant (model id ending :free) with no pin." className="col-span-2"><Input value={f.refPin} onChange={set("refPin")} placeholder="open-inference/bf16" /></Field>
                <Field label="Reference API key"><Input type="password" autoComplete="new-password" value={f.refKey} onChange={set("refKey")} /></Field>
              </>}
            </div>
          </details>
          {(err || step) && <p className={`col-span-2 text-xs ${err ? "text-bad" : "text-ink-3"}`} role={err ? "alert" : "status"}>{err || step}</p>}
          <div className="col-span-2 flex justify-end"><Button variant="primary" disabled={busy}><Play size={14} />Verify now</Button></div>
        </CardBody></Card>
      </form>
    </>
  );
}
