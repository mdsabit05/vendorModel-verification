import { Play, Plus } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { PageHead } from "@/layouts/AppLayout";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/form";
import { StateBadge, Pill } from "@/components/ui/badge";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { TrendChart } from "@/components/charts/TrendChart";
import { useGet, usePost } from "@/services/api";
import { ago, short, when } from "@/lib/utils";

const PRECISIONS = ["", "BF16", "FP16", "FP8", "INT8", "INT4", "GPTQ", "AWQ", "GGUF"];

export function Deployments() {
  const { data, isLoading } = useGet<any[]>("/api/deployments", { refetchMs: 8000 });
  const { data: vendors } = useGet<any[]>("/api/vendors");
  const { data: models } = useGet<any[]>("/api/models");
  const [open, setOpen] = useState(false);
  const empty = { vendorId: "", modelId: "", label: "", baseUrl: "", apiKey: "", vendorModelId: "", providerPin: "", claimedRevision: "", claimedPrecision: "", claimedQuantMethod: "", declaredContextWindow: "", weightsUrl: "", runtimeConfigUrl: "", inPrice: "", outPrice: "", interval: "", toolsOnly: false };
  const [f, setF] = useState(empty);
  const create = usePost();
  const set = (k: keyof typeof empty) => (e: any) => setF({ ...f, [k]: e.target.value });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = (v: string) => v.trim() || null;
    await create.mutateAsync({ path: "/api/deployments", body: {
      vendorId: f.vendorId, modelId: f.modelId, label: f.label, baseUrl: f.baseUrl, apiKey: f.apiKey, vendorModelId: f.vendorModelId, providerPin: n(f.providerPin), claimedRevision: n(f.claimedRevision), claimedPrecision: n(f.claimedPrecision), claimedQuantMethod: n(f.claimedQuantMethod),
      declaredContextWindow: f.declaredContextWindow ? Number(f.declaredContextWindow) : null, weightsUrl: n(f.weightsUrl), runtimeConfigUrl: n(f.runtimeConfigUrl),
      pricing: f.inPrice && f.outPrice ? { inputPerMTok: Number(f.inPrice), outputPerMTok: Number(f.outPrice) } : null, planParams: f.toolsOnly ? { toolsOnly: true, confirmationRounds: 0 } : undefined, planMethods: f.toolsOnly ? ["integrity", "performance", "benchmark", "quantization"] : undefined, monitoringEnabled: !!f.interval, monitoringIntervalMinutes: f.interval ? Number(f.interval) : null } });
    setOpen(false); setF(empty);
  };
  return (
    <>
      <PageHead title="Deployments" sub="A deployment is one model served by one vendor at one endpoint, with its claimed revision and precision." right={<Button variant="primary" onClick={() => setOpen(true)}><Plus size={14} />Add deployment</Button>} />
      <Card><Table><thead><tr><Th>Vendor / model</Th><Th>Claims</Th><Th>Baseline</Th><Th>Latest</Th><Th>Alerts</Th><Th>Monitoring</Th></tr></thead>
        <tbody>{(data ?? []).map((d) => (
          <Tr key={d.id}><Td><Link className="font-medium hover:text-accent" to={`/deployments/${d.id}`}>{d.vendor_name}</Link><div className="text-xs text-ink-3">{d.model_name} · {d.label}</div></Td>
            <Td className="mono text-xs">{d.claimed_precision ?? "no precision"}{d.claimed_quant_method ? ` · ${d.claimed_quant_method}` : ""}<div className="text-ink-3">{d.claimed_revision ? short(d.claimed_revision, 10) : "no revision"}</div></Td>
            <Td>{d.approved_baseline_run_id ? <Pill tone="ok">approved</Pill> : <Pill tone="warn">none</Pill>}</Td>
            <Td>{d.latest_run_id ? <Link to={`/runs/${d.latest_run_id}`}><StateBadge state={d.latest_verdict ?? d.latest_status} /></Link> : "—"}</Td><Td className="mono">{d.open_alerts}</Td>
            <Td className="text-xs text-ink-2">{d.monitoring_enabled ? `every ${d.monitoring_interval_minutes} min` : "manual"}</Td></Tr>))}
          {!isLoading && !data?.length && <tr><Td colSpan={6} className="py-10 text-center text-ink-3">No deployments.</Td></tr>}</tbody></Table></Card>
      <Dialog wide open={open} onClose={() => setOpen(false)} title="Add deployment">
        <form className="grid grid-cols-2 gap-4" onSubmit={submit}>
          <Field label="Vendor"><Select required value={f.vendorId} onChange={set("vendorId")}><option value="">Select…</option>{vendors?.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</Select></Field>
          <Field label="Model"><Select required value={f.modelId} onChange={set("modelId")}><option value="">Select…</option>{models?.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select></Field>
          <Field label="Label"><Input required value={f.label} onChange={set("label")} placeholder="production" /></Field>
          <Field label="Model id at vendor"><Input required name="vendor-model-id" autoComplete="off" value={f.vendorModelId} onChange={set("vendorModelId")} placeholder="meta-llama/Llama-3.3-70B-Instruct" /></Field>
          <Field label="Provider pin (OpenRouter)" hint="Only for aggregators: the provider tag to test, e.g. featherless/fp8. Every request is sent to that provider only." className="col-span-2"><Input value={f.providerPin} onChange={set("providerPin")} placeholder="featherless/fp8" /></Field>
          <Field label="API base URL" hint="OpenAI-compatible, ending in /v1" className="col-span-2"><Input type="url" required value={f.baseUrl} onChange={set("baseUrl")} /></Field>
          <Field label="API key" hint="Encrypted at rest (AES-256-GCM). Never returned to the browser." className="col-span-2"><Input type="password" name="vendor-api-key" required value={f.apiKey} onChange={set("apiKey")} autoComplete="new-password" /></Field>
          <Field label="Claimed revision"><Input value={f.claimedRevision} onChange={set("claimedRevision")} /></Field>
          <Field label="Claimed precision"><Select value={f.claimedPrecision} onChange={set("claimedPrecision")}>{PRECISIONS.map((p) => <option key={p} value={p}>{p || "not declared"}</option>)}</Select></Field>
          <Field label="Claimed quantization method"><Input value={f.claimedQuantMethod} onChange={set("claimedQuantMethod")} placeholder="e.g. AWQ 4-bit g128" /></Field>
          <Field label="Declared context window"><Input type="number" min={1} value={f.declaredContextWindow} onChange={set("declaredContextWindow")} /></Field>
          <Field label="Weights URL (if disclosed)" hint="HuggingFace repo or .safetensors file"><Input type="url" value={f.weightsUrl} onChange={set("weightsUrl")} /></Field>
          <Field label="Runtime config URL" hint="JSON document disclosing dtype/quantization"><Input type="url" value={f.runtimeConfigUrl} onChange={set("runtimeConfigUrl")} /></Field>
          <Field label="Price in ($/M tok)"><Input type="number" step="any" value={f.inPrice} onChange={set("inPrice")} /></Field>
          <Field label="Price out ($/M tok)"><Input type="number" step="any" value={f.outPrice} onChange={set("outPrice")} /></Field>
          <Field label="Scheduled monitoring (minutes)" hint="Leave empty for manual runs only; minimum 15"><Input type="number" min={15} value={f.interval} onChange={set("interval")} /></Field>
          <label className="col-span-2 flex items-start gap-3 rounded-md border border-line p-3 text-xs text-ink-2"><input type="checkbox" className="mt-0.5 accent-[#338ced]" checked={f.toolsOnly} onChange={(e) => setF({ ...f, toolsOnly: e.target.checked })} /><span><b className="text-ink">Tool-calling-only model</b> (constrained decoding: never writes text, only returns tool calls). The platform attaches a tool to each request and scores only the tool-calling items.</span></label>
          {create.error && <p className="col-span-2 text-xs text-bad" role="alert">{(create.error as Error).message}</p>}
          <div className="col-span-2 flex justify-end"><Button variant="primary" disabled={create.isPending}>Add deployment</Button></div>
        </form>
      </Dialog>
    </>
  );
}

export function DeploymentDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const { data } = useGet<any>(`/api/deployments/${id}`, { refetchMs: 6000 });
  const verify = usePost();
  if (!data) return <p className="text-sm text-ink-3">Loading…</p>;
  const { deployment: d, vendor, model } = data;
  const active = data.runs.find((r: any) => ["queued", "running"].includes(r.status));
  return (
    <>
      <PageHead title={`${vendor.name} · ${d.label}`} sub={<>{model.name} at <span className="mono">{d.baseUrl}</span></>}
        right={<Button variant="primary" disabled={!!active || verify.isPending} onClick={async () => { const r = await verify.mutateAsync({ path: `/api/deployments/${id}/verify`, body: {} }); nav(`/runs/${r.id}`); }}><Play size={14} />{active ? "Run in progress" : "Run verification"}</Button>} />
      <div className="grid grid-cols-3 gap-6">
        <Card><CardHeader title="Declared configuration" /><CardBody className="space-y-2 text-[13px]">
          {[["Model id", d.vendorModelId], ["Provider pin", d.providerPin], ["Claimed revision", d.claimedRevision], ["Claimed precision", d.claimedPrecision], ["Quantization method", d.claimedQuantMethod], ["Context window", d.declaredContextWindow], ["Weights URL", d.weightsUrl], ["Runtime config", d.runtimeConfigUrl], ["API key", d.hasApiKey ? "stored, encrypted" : "missing"], ["Monitoring", d.monitoringEnabled ? `every ${d.monitoringIntervalMinutes} min` : "manual"]].map(([k, v]) => <div key={k as string} className="flex justify-between gap-3"><span className="text-ink-3">{k}</span><span className="mono break-all text-right">{v ?? "—"}</span></div>)}</CardBody></Card>
        <Card className="col-span-2"><CardHeader title="Quality trend" /><CardBody><TrendChart points={data.scores.filter((s: any) => s.metric === "benchmark.accuracy").map((s: any) => ({ at: s.createdAt, value: s.value, low: s.ciLow, high: s.ciHigh, n: s.n, series: "accuracy" }))} /></CardBody></Card>
        <Card className="col-span-2"><CardHeader title="Runs" hint="Approve one completed run as the baseline that drift is measured against" />
          <Table><thead><tr><Th>Started</Th><Th>Trigger</Th><Th>Status</Th><Th>Verdict</Th><Th /></tr></thead><tbody>{data.runs.map((r: any) => (
            <Tr key={r.id}><Td><Link className="hover:text-accent" to={`/runs/${r.id}`}>{when(r.queuedAt)}</Link></Td><Td className="text-xs text-ink-3">{r.trigger}</Td><Td><StateBadge state={r.status} /></Td><Td>{r.verdict ? <StateBadge state={r.verdict} /> : "—"}</Td>
              <Td className="text-right">{d.approvedBaselineRunId === r.id ? <Pill tone="ok">baseline</Pill> : r.status === "completed" && r.verdict !== "UNREACHABLE" && <Button size="sm" onClick={() => verify.mutate({ path: `/api/deployments/${id}/baseline`, body: { runId: r.id } })}>Approve as baseline</Button>}</Td></Tr>))}</tbody></Table></Card>
        <Card><CardHeader title="Deployment snapshots" hint="Observable configuration over time" /><CardBody>{data.snapshots.map((s: any) => <div key={s.id} className="flex justify-between border-b border-line-soft py-2 text-xs last:border-0"><span className="mono">{short(s.digest, 12)}</span><span className="text-ink-3">{ago(s.createdAt)}</span></div>)}{!data.snapshots.length && <p className="text-xs text-ink-3">None yet.</p>}</CardBody></Card>
      </div>
    </>
  );
}
