import { Download, FileText, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { PageHead } from "@/layouts/AppLayout";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Select } from "@/components/ui/form";
import { Pill, StateBadge } from "@/components/ui/badge";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { Tabs } from "@/components/ui/tabs";
import { PercentileBars, CategoryBars } from "@/components/charts/Bars";
import { BenchmarkPanel, DriftPanel, Findings, IntegrityPanel, PerformancePanel, QuantPanel, SimilarityPanel, VerdictPanel } from "@/components/verification/Results";
import { api, useGet } from "@/services/api";
import { METHOD_LABELS, type Method } from "@vv/shared-types";
import { short, when } from "@/lib/utils";
import { ReverifyButton } from "@/pages/Reports";

export function VerificationHistory() {
  const navigate = useNavigate();
  const [verdict, setVerdict] = useState("");
  const { data } = useGet<any[]>(`/api/runs?limit=100${verdict ? `&verdict=${verdict}` : ""}`, { refetchMs: 8000 });
  return (
    <>
      <PageHead title="Verification history" sub="Every run is retained; evidence is append-only and never overwritten." right={<Select className="w-44" value={verdict} onChange={(e) => setVerdict(e.target.value)}><option value="">All verdicts</option>{["CONSISTENT", "DEGRADED", "INCONSISTENT", "INCONCLUSIVE", "UNREACHABLE"].map((v) => <option key={v}>{v}</option>)}</Select>} />
      <Card><Table><thead><tr><Th>Started</Th><Th>Vendor / deployment</Th><Th>Trigger</Th><Th>Status</Th><Th>Verdict</Th><Th>Evidence digest</Th></tr></thead>
        <tbody>{(data ?? []).map((r) => (
          <Tr key={r.id} className="cursor-pointer" onClick={(e) => { if (!(e.target as HTMLElement).closest("a")) navigate(`/runs/${r.id}`); }}><Td><Link className="hover:text-accent" to={`/runs/${r.id}`}>{when(r.queuedAt)}</Link></Td><Td>{r.vendorName}<div className="text-xs text-ink-3">{r.modelName} · {r.deploymentLabel}</div></Td><Td className="text-xs text-ink-3">{r.trigger}</Td>
            <Td><StateBadge state={r.status} />{r.progress?.message && <div className="mt-1 text-[11px] text-ink-3">{r.progress.message}</div>}</Td><Td>{r.verdict ? <StateBadge state={r.verdict} /> : "—"}</Td><Td className="mono text-xs text-ink-3">{short(r.artifactDigest, 14)}</Td></Tr>))}
          {!data?.length && <tr><Td colSpan={6} className="py-10 text-center text-ink-3">No runs.</Td></tr>}</tbody></Table></Card>
    </>
  );
}

export function RunDetail() {
  const { id } = useParams();
  const { data, refetch } = useGet<any>(`/api/runs/${id}`, { refetchMs: 3000 });
  const { data: bench } = useGet<any>(data?.run?.status === "completed" ? `/api/runs/${id}/analysis/benchmark` : null);
  const [tab, setTab] = useState<Method>("benchmark");
  const [integrity, setIntegrity] = useState<any>(null);
  if (!data) return <p className="text-sm text-ink-3">Loading…</p>;
  const { run, vendor, model, deployment } = data;
  const a = run.analysis ?? {};
  const running = ["queued", "running"].includes(run.status);
  const methods = Object.keys(METHOD_LABELS) as Method[];
  return (
    <>
      <PageHead title={`${vendor.name} · ${deployment.label}`} sub={<>{model.name} · started {when(run.queuedAt)} · {run.trigger}</>}
        right={<div className="flex items-center gap-2"><StateBadge state={run.status} />{deployment.isBaseline && <Pill tone="ok">approved baseline</Pill>}{!running && <ReverifyButton deploymentId={deployment.id} size="md" />}
          {run.status === "completed" && <><Link to={`/reports/${run.id}`}><Button><FileText size={14} />Report</Button></Link>
            <Button onClick={async () => setIntegrity(await api.get(`/api/runs/${id}/integrity`))}><ShieldCheck size={14} />Verify evidence</Button>
            <a href={`/api/runs/${run.id}/artifact`}><Button><Download size={14} />Artifact</Button></a></>}</div>} />
      {integrity && <p role="status" className={`mb-4 rounded-md border px-4 py-2.5 text-xs ${integrity.valid ? "border-[#3fb76855] text-ok" : "border-[#ff4d5e55] text-crit"}`}>{integrity.valid ? "Evidence artifact matches its recorded digest — untouched since collection." : `INTEGRITY FAILURE: ${integrity.problems.join("; ")}`} <span className="mono ml-2 text-ink-3">{short(integrity.fileDigest, 20)}</span></p>}
      {running && <Card className="mb-6"><CardBody className="pt-5"><div className="flex items-center gap-3 text-sm"><span className="inline-block h-2 w-2 animate-pulse rounded-full bg-accent" />Collecting evidence… <span className="text-ink-3">{run.progress?.message ?? "waiting for a worker"}</span></div></CardBody></Card>}
      {run.status === "failed" && <Card className="mb-6 border-[#5a2a27]"><CardBody className="pt-5"><div className="eyebrow mb-2 !text-bad">Run failed</div><pre className="mono max-h-40 overflow-auto text-xs whitespace-pre-wrap text-ink-2">{run.error}</pre></CardBody></Card>}
      {run.status === "completed" && <div className="space-y-6">
        <VerdictPanel verdict={run.verdictDetail} />
        {a.comparison && <Card><CardHeader title="Comparison with approved baseline" hint={a.comparison.compatible ? "Experiments are compatible" : "Experiments are NOT compatible: affected deltas were not computed"} right={<StateBadge state={a.comparison.compatible ? "NORMAL" : "INCONSISTENT"} label={a.comparison.compatible ? "Compatible" : "Incompatible"} />} />
          <CardBody className="space-y-2">{a.comparison.issues.map((i: any, k: number) => <p key={k} className="text-xs text-ink-2"><Pill tone={i.severity === "blocking" ? "bad" : "warn"} className="mr-2">{i.severity}</Pill>{i.detail}</p>)}
            {a.comparison.changes.map((c: any, k: number) => <p key={k} className="text-xs text-ink-2"><StateBadge state={c.severity} /> <span className="ml-2">{c.detail}</span></p>)}{!a.comparison.issues.length && !a.comparison.changes.length && <p className="text-xs text-ink-3">No changes from baseline.</p>}</CardBody></Card>}
        <Card><CardBody className="pt-2">
          <Tabs value={tab} onChange={setTab} items={methods.map((m) => ({ id: m, label: METHOD_LABELS[m], badge: a[m]?.findings?.some((f: any) => ["high", "critical"].includes(f.severity)) ? <span className="h-1.5 w-1.5 rounded-full bg-bad" aria-label="has serious findings" /> : undefined }))} />
          <div className="space-y-6 pt-5">
            {tab === "benchmark" && <><BenchmarkPanel a={a.benchmark} items={bench?.metrics?.items} />{a.benchmark?.metrics?.categories && <div><div className="eyebrow mb-2">Category accuracy</div><CategoryBars data={a.benchmark.metrics.categories} /></div>}</>}
            {tab === "quantization" && <QuantPanel a={a.quantization} />}{tab === "similarity" && <SimilarityPanel a={a.similarity} />}
            {tab === "performance" && <PerformancePanel a={a.performance} Bars={PercentileBars} />}{tab === "drift" && <DriftPanel a={a.drift} />}{tab === "integrity" && <IntegrityPanel a={a.integrity} />}
            <div className="border-t border-line pt-4"><div className="eyebrow mb-2">Findings</div><Findings list={a[tab]?.findings ?? []} /></div>
          </div></CardBody></Card>
        <Card><CardHeader title="Evidence" />
          <CardBody className="space-y-1.5 text-xs">{[["Plan digest", run.planDigest], ["Config digest", run.configDigest], ["Artifact digest", run.artifactDigest], ["Artifact path", run.artifactPath]].map(([k, v]) => <div key={k} className="flex justify-between"><span className="text-ink-3">{k}</span><span className="mono">{v}</span></div>)}
            <Link className="mt-2 inline-block text-accent" to={`/evidence?runId=${run.id}`}>Open in evidence explorer →</Link></CardBody></Card>
      </div>}
      <span hidden onClick={() => refetch()} />
    </>
  );
}
