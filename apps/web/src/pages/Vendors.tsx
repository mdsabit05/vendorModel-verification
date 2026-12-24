import { Plus } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { PageHead } from "@/layouts/AppLayout";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/form";
import { StateBadge } from "@/components/ui/badge";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { Tabs } from "@/components/ui/tabs";
import { TrendChart } from "@/components/charts/TrendChart";
import { PercentileBars } from "@/components/charts/Bars";
import { BenchmarkPanel, DriftPanel, Findings, IntegrityPanel, PerformancePanel, QuantPanel, SimilarityPanel, VerdictPanel } from "@/components/verification/Results";
import { useGet, usePost } from "@/services/api";
import { ago, when } from "@/lib/utils";

export function Vendors() {
  const { data, isLoading } = useGet<any[]>("/api/vendors");
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: "", website: "", notes: "" });
  const create = usePost();
  return (
    <>
      <PageHead title="Vendors" sub="Inference providers under investigation. Each vendor keeps its own deployments, configuration and history." right={<Button variant="primary" onClick={() => setOpen(true)}><Plus size={14} />Register vendor</Button>} />
      <Card><Table><thead><tr><Th>Vendor</Th><Th>Deployments</Th><Th>Latest verdict</Th><Th>Open alerts</Th><Th>Registered</Th></tr></thead>
        <tbody>{(data ?? []).map((v) => (
          <Tr key={v.id}><Td><Link className="font-medium hover:text-accent" to={`/vendors/${v.id}`}>{v.name}</Link>{v.website && <div className="text-xs text-ink-3">{v.website}</div>}</Td><Td className="mono">{v.deployments}</Td>
            <Td>{v.latest_verdict ? <StateBadge state={v.latest_verdict} /> : <span className="text-xs text-ink-3">not verified</span>}</Td><Td className="mono">{v.open_alerts}</Td><Td className="text-xs text-ink-3">{ago(v.created_at)}</Td></Tr>))}
          {!isLoading && !data?.length && <tr><Td colSpan={5} className="py-10 text-center text-ink-3">No vendors registered.</Td></tr>}</tbody></Table></Card>
      <Dialog open={open} onClose={() => setOpen(false)} title="Register vendor">
        <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); await create.mutateAsync({ path: "/api/vendors", body: { name: f.name, website: f.website || null, notes: f.notes || null } }); setOpen(false); setF({ name: "", website: "", notes: "" }); }}>
          <Field label="Name"><Input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Website"><Input type="url" value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} placeholder="https://" /></Field>
          <Field label="Notes"><Textarea rows={3} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
          <div className="flex justify-end"><Button variant="primary" disabled={create.isPending}>Register</Button></div>
        </form>
      </Dialog>
    </>
  );
}

export function VendorDetail() {
  const { id } = useParams();
  const { data } = useGet<any>(`/api/vendors/${id}`, { refetchMs: 8000 });
  const [depId, setDepId] = useState<string | null>(null);
  const [tab, setTab] = useState("benchmark");
  const dep = data?.deployments?.find((d: any) => d.id === (depId ?? data.deployments[0]?.id));
  const { data: dd } = useGet<any>(dep ? `/api/deployments/${dep.id}` : null);
  if (!data) return <p className="text-sm text-ink-3">Loading…</p>;
  const a = dd?.latest?.analysis ?? {};
  return (
    <>
      <PageHead title={data.vendor.name} sub={[data.vendor.website, data.vendor.notes].filter(Boolean).join(" · ") || "Vendor profile"} />
      <div className="space-y-6">
        <Card><CardHeader title="Deployments" hint="Vendor-specific configuration is retained per deployment" />
          <Table><thead><tr><Th>Label</Th><Th>Model</Th><Th>Endpoint</Th><Th>Claimed precision</Th><Th>Monitoring</Th></tr></thead>
            <tbody>{data.deployments.map((d: any) => (
              <Tr key={d.id} className={d.id === dep?.id ? "bg-[#1d1e1f]" : ""}><Td><button className="cursor-pointer font-medium hover:text-accent" onClick={() => setDepId(d.id)}>{d.label}</button> <Link className="ml-2 text-xs text-ink-3 hover:text-accent" to={`/deployments/${d.id}`}>open →</Link></Td><Td>{d.modelName}</Td><Td className="mono text-xs">{d.baseUrl}</Td><Td className="mono">{d.claimedPrecision ?? "—"}{d.claimedQuantMethod ? ` · ${d.claimedQuantMethod}` : ""}</Td><Td>{d.monitoringEnabled ? `every ${d.monitoringIntervalMinutes ?? 360} min` : "manual"}</Td></Tr>))}
              {!data.deployments.length && <tr><Td colSpan={5} className="py-8 text-center text-ink-3">No deployments. Add one from <Link className="text-accent" to="/deployments">Deployments</Link>.</Td></tr>}</tbody></Table></Card>
        {dd?.latest && <>
          <VerdictPanel verdict={dd.latest.verdictDetail} />
          <Card><CardBody className="pt-2">
            <Tabs value={tab} onChange={setTab} items={[{ id: "benchmark", label: "Benchmark" }, { id: "quantization", label: "Quantization" }, { id: "similarity", label: "Similarity" }, { id: "performance", label: "Performance" }, { id: "drift", label: "Drift" }, { id: "integrity", label: "Integrity" }]} />
            <div className="pt-5">
              {tab === "benchmark" && <BenchmarkPanel a={a.benchmark} />}{tab === "quantization" && <QuantPanel a={a.quantization} />}{tab === "similarity" && <SimilarityPanel a={a.similarity} />}
              {tab === "performance" && <PerformancePanel a={a.performance} Bars={PercentileBars} />}{tab === "drift" && <DriftPanel a={a.drift} />}{tab === "integrity" && <IntegrityPanel a={a.integrity} />}
              <div className="mt-6 border-t border-line pt-4"><div className="eyebrow mb-2">Findings</div><Findings list={a[tab]?.findings ?? []} /></div>
            </div></CardBody></Card>
          <Card><CardHeader title="Quality history" /><CardBody><TrendChart points={(dd.scores ?? []).filter((s: any) => s.metric === "benchmark.accuracy").map((s: any) => ({ at: s.createdAt, value: s.value, low: s.ciLow, high: s.ciHigh, n: s.n, series: "accuracy" }))} /></CardBody></Card>
        </>}
        <div className="grid grid-cols-2 gap-6">
          <Card><CardHeader title="Verification history & reports" /><CardBody>{data.runs.slice(0, 12).map((r: any) => <div key={r.id} className="flex items-center justify-between border-b border-line-soft py-2 text-[13px] last:border-0"><Link className="hover:text-accent" to={`/runs/${r.id}`}>{when(r.queued_at)}</Link><span className="flex items-center gap-3"><StateBadge state={r.verdict ?? r.status} />{r.status === "completed" && <Link className="text-xs text-accent" to={`/reports/${r.id}`}>report</Link>}</span></div>)}{!data.runs.length && <p className="text-xs text-ink-3">No runs.</p>}</CardBody></Card>
          <Card><CardHeader title="Alerts" /><CardBody>{data.alerts.map((al: any) => <div key={al.id} className="border-b border-line-soft py-2 last:border-0"><div className="flex items-center gap-2"><StateBadge state={al.severity} /><span className="text-[13px] font-medium">{al.title}</span></div><p className="mt-1 text-xs text-ink-3">{al.change}</p></div>)}{!data.alerts.length && <p className="text-xs text-ink-3">No alerts.</p>}</CardBody></Card>
        </div>
      </div>
    </>
  );
}
