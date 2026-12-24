import { Plus } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { PageHead } from "@/layouts/AppLayout";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/form";
import { Pill } from "@/components/ui/badge";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { useGet, usePost } from "@/services/api";
import { ago, short, when } from "@/lib/utils";

const PRECISIONS = ["BF16", "FP16", "FP8", "INT8", "INT4", "GPTQ", "AWQ", "GGUF"];

export function Models() {
  const { data, isLoading } = useGet<any[]>("/api/models");
  const [open, setOpen] = useState(false);
  const empty = { name: "", family: "", referenceRepo: "", referenceRevision: "", referencePrecision: "", referenceBaseUrl: "", referenceApiKey: "", referenceModelId: "", referenceProviderPin: "" };
  const [f, setF] = useState(empty);
  const create = usePost();
  const set = (k: keyof typeof empty) => (e: any) => setF({ ...f, [k]: e.target.value });
  return (
    <>
      <PageHead title="Models" sub="Open-source models and their approved reference checkpoints. Verification compares each vendor's deployment against the reference." right={<Button variant="primary" onClick={() => setOpen(true)}><Plus size={14} />Register model</Button>} />
      <Card><Table><thead><tr><Th>Model</Th><Th>Reference checkpoint</Th><Th>Reference source</Th><Th>Deployments</Th></tr></thead>
        <tbody>{(data ?? []).map((m) => (
          <Tr key={m.id}><Td><Link className="font-medium hover:text-accent" to={`/models/${m.id}`}>{m.name}</Link><div className="text-xs text-ink-3">{m.family}</div></Td>
            <Td className="mono text-xs">{m.reference_repo ?? "—"}{m.reference_revision ? `@${short(m.reference_revision, 7)}` : ""} {m.reference_precision && <Pill className="ml-1">{m.reference_precision}</Pill>}</Td>
            <Td>{m.reference_base_url ? <Pill tone="ok">live endpoint</Pill> : m.snapshots > 0 ? <Pill tone="info">{m.snapshots} snapshot(s)</Pill> : <Pill tone="warn">none — similarity limited</Pill>}</Td><Td className="mono">{m.deployments}</Td></Tr>))}
          {!isLoading && !data?.length && <tr><Td colSpan={4} className="py-10 text-center text-ink-3">No models registered.</Td></tr>}</tbody></Table></Card>
      <Dialog wide open={open} onClose={() => setOpen(false)} title="Register model">
        <form className="grid grid-cols-2 gap-4" onSubmit={async (e) => { e.preventDefault(); const n = (v: string) => v.trim() || null; await create.mutateAsync({ path: "/api/models", body: { name: f.name, family: n(f.family), referenceRepo: n(f.referenceRepo), referenceRevision: n(f.referenceRevision), referencePrecision: n(f.referencePrecision), referenceBaseUrl: n(f.referenceBaseUrl), referenceApiKey: n(f.referenceApiKey), referenceModelId: n(f.referenceModelId), referenceProviderPin: n(f.referenceProviderPin) } }); setOpen(false); setF(empty); }}>
          <Field label="Name" className="col-span-2"><Input required value={f.name} onChange={set("name")} placeholder="Llama-3.3-70B-Instruct" /></Field>
          <Field label="Family"><Input value={f.family} onChange={set("family")} /></Field>
          <Field label="Reference precision"><Select value={f.referencePrecision} onChange={set("referencePrecision")}><option value="">None / not applicable</option>{PRECISIONS.map((p) => <option key={p}>{p}</option>)}</Select></Field>
          <Field label="Reference repository" hint="e.g. meta-llama/Llama-3.3-70B-Instruct"><Input value={f.referenceRepo} onChange={set("referenceRepo")} /></Field>
          <Field label="Reference revision (commit)"><Input value={f.referenceRevision} onChange={set("referenceRevision")} /></Field>
          <div className="col-span-2 border-t border-line pt-3 text-xs text-ink-3">Optional live reference endpoint (an official BF16 deployment you trust). Without one, capture an approved reference snapshot later.</div>
          <Field label="Reference base URL"><Input type="url" value={f.referenceBaseUrl} onChange={set("referenceBaseUrl")} placeholder="https://…/v1" /></Field>
          <Field label="Reference model id"><Input name="ref-model-id" autoComplete="off" value={f.referenceModelId} onChange={set("referenceModelId")} /></Field>
          <Field label="Reference provider pin" hint="Only if the reference is on OpenRouter: the provider tag to pin it to, e.g. open-inference/bf16. Leave empty for a :free model." className="col-span-2"><Input value={f.referenceProviderPin} onChange={set("referenceProviderPin")} placeholder="open-inference/bf16" /></Field>
          <Field label="Reference API key" hint="Encrypted at rest; never sent back to the browser." className="col-span-2"><Input type="password" name="ref-api-key" value={f.referenceApiKey} onChange={set("referenceApiKey")} autoComplete="new-password" /></Field>
          <div className="col-span-2 flex justify-end"><Button variant="primary" disabled={create.isPending}>Register</Button></div>
        </form>
      </Dialog>
    </>
  );
}

export function ModelDetail() {
  const { id } = useParams();
  const { data, refetch } = useGet<any>(`/api/models/${id}`);
  const cap = usePost();
  const patch = usePost();
  const [edit, setEdit] = useState(false);
  const [g, setG] = useState<Record<string, string>>({});
  if (!data) return <p className="text-sm text-ink-3">Loading…</p>;
  const m = data.model;
  const keys = ["referenceRepo", "referenceRevision", "referenceBaseUrl", "referenceModelId", "referenceProviderPin"] as const;
  const gs = (k: string) => (e: any) => setG({ ...g, [k]: e.target.value });
  return (
    <>
      <PageHead title={m.name} sub={m.family} right={<Button variant="primary" onClick={() => { setG(Object.fromEntries(keys.map((k) => [k, m[k] ?? ""]).concat([["referenceApiKey", ""]]))); setEdit(true); }}>Set reference model</Button>} />
      <Dialog open={edit} onClose={() => setEdit(false)} title="Set reference model">
        <form className="grid grid-cols-2 gap-4" onSubmit={async (e) => { e.preventDefault(); const n = (v: string) => v?.trim() || null; await patch.mutateAsync({ path: `/api/models/${id}`, method: "patch", body: { referenceRepo: n(g.referenceRepo!), referenceRevision: n(g.referenceRevision!), referenceBaseUrl: n(g.referenceBaseUrl!), referenceModelId: n(g.referenceModelId!), referenceProviderPin: n(g.referenceProviderPin!), ...(g.referenceApiKey?.trim() ? { referenceApiKey: g.referenceApiKey.trim() } : {}) } }); setEdit(false); refetch(); }}>
          <Field label="Reference base URL" hint="OpenRouter: https://openrouter.ai/api/v1" className="col-span-2"><Input type="url" value={g.referenceBaseUrl ?? ""} onChange={gs("referenceBaseUrl")} placeholder="https://openrouter.ai/api/v1" /></Field>
          <Field label="Reference model id" hint="e.g. google/gemma-4-31b-it:free" className="col-span-2"><Input autoComplete="off" value={g.referenceModelId ?? ""} onChange={gs("referenceModelId")} /></Field>
          <Field label="Reference provider pin" hint="Leave empty for a :free model" className="col-span-2"><Input value={g.referenceProviderPin ?? ""} onChange={gs("referenceProviderPin")} /></Field>
          <Field label="Reference API key" hint="Leave empty to keep the stored key. Encrypted at rest." className="col-span-2"><Input type="password" autoComplete="new-password" value={g.referenceApiKey ?? ""} onChange={gs("referenceApiKey")} /></Field>
          <Field label="Reference repository" hint="Optional, e.g. google/gemma-4-31b-it"><Input value={g.referenceRepo ?? ""} onChange={gs("referenceRepo")} /></Field>
          <Field label="Reference revision (commit)"><Input value={g.referenceRevision ?? ""} onChange={gs("referenceRevision")} /></Field>
          <div className="col-span-2 flex justify-end"><Button variant="primary" disabled={patch.isPending}>Save</Button></div>
        </form>
      </Dialog>
      <div className="grid grid-cols-3 gap-6">
        <Card className="col-span-1"><CardHeader title="Approved reference" /><CardBody className="space-y-2 text-[13px]">
          {[["Repository", m.referenceRepo], ["Revision", m.referenceRevision], ["Precision", m.referencePrecision], ["Live endpoint", m.referenceBaseUrl], ["Endpoint model id", m.referenceModelId], ["Reference provider pin", m.referenceProviderPin], ["API key", m.hasReferenceKey ? "stored (encrypted)" : "—"]].map(([k, v]) => <div key={k} className="flex justify-between gap-3"><span className="text-ink-3">{k}</span><span className="mono text-right break-all">{v ?? "—"}</span></div>)}</CardBody></Card>
        <Card className="col-span-2"><CardHeader title="Reference snapshots" hint="Immutable captures of the reference's outputs; used when no live reference endpoint is reachable" right={<Button disabled={!m.referenceBaseUrl || cap.isPending} onClick={async () => { await cap.mutateAsync({ path: `/api/models/${id}/reference-snapshots`, body: { label: `snapshot ${new Date().toISOString().slice(0, 10)}` } }); setTimeout(() => refetch(), 4000); }}>Capture snapshot</Button>} />
          <Table><thead><tr><Th>Label</Th><Th>Suite</Th><Th>Digest</Th><Th>Captured</Th></tr></thead><tbody>{data.snapshots.map((s: any) => <Tr key={s.id}><Td>{s.label}</Td><Td className="mono">{s.suiteKey}</Td><Td className="mono text-xs">{short(s.digest, 16)}</Td><Td className="text-xs text-ink-3">{when(s.createdAt)}</Td></Tr>)}{!data.snapshots.length && <tr><Td colSpan={4} className="py-6 text-center text-xs text-ink-3">None captured{m.referenceBaseUrl ? "" : " (configure a reference endpoint first)"}.</Td></tr>}</tbody></Table></Card>
        <Card className="col-span-3"><CardHeader title="Deployments of this model" /><Table><thead><tr><Th>Vendor</Th><Th>Label</Th><Th>Claimed precision</Th><Th>Revision</Th></tr></thead><tbody>{data.deployments.map((d: any) => <Tr key={d.id}><Td>{d.vendorName}</Td><Td><Link className="hover:text-accent" to={`/deployments/${d.id}`}>{d.label}</Link></Td><Td className="mono">{d.claimedPrecision ?? "—"}</Td><Td className="mono">{short(d.claimedRevision, 10)}</Td></Tr>)}</tbody></Table></Card>
      </div>
    </>
  );
}
