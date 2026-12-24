import { Link } from "react-router-dom";
import { PageHead } from "@/layouts/AppLayout";
import { Card, CardHeader, CardBody, Stat } from "@/components/ui/card";
import { StateBadge } from "@/components/ui/badge";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { TrendChart } from "@/components/charts/TrendChart";
import { useGet } from "@/services/api";
import { ago, pct, num } from "@/lib/utils";

export default function Dashboard() {
  const { data: d, isLoading } = useGet<any>("/api/dashboard", { refetchMs: 10000 });
  if (isLoading || !d) return <p className="text-sm text-ink-3">Loading…</p>;
  const c = d.counts;
  const multi = d.trend.some((x: any) => x.deployment_id !== d.trend[0]?.deployment_id);
  return (
    <>
      <PageHead title="Dashboard" sub="Latest verification state of every monitored deployment. Four dimensions are shown separately; there is no blended score." />
      <div className="mb-6 grid grid-cols-5 gap-4">
        {([["Vendors", c.vendors], ["Models", c.models], ["Deployments", c.deployments], ["Open alerts", c.open_alerts], ["Active runs", c.active_runs]] as [string, number][]).map(([l, v]) => (
          <Card key={l} className="p-5"><Stat label={l} value={v} /></Card>))}
      </div>
      <Card className="mb-6">
        <CardHeader title="Latest verification results" hint="Most recent completed run per deployment" />
        <Table><thead><tr><Th>Deployment</Th><Th>Verdict</Th><Th>Accuracy</Th><Th>Drift</Th><Th>Quantization</Th><Th>TTFT p50</Th><Th>Avail.</Th><Th>When</Th></tr></thead>
          <tbody>{d.latest.map((r: any) => (
            <Tr key={r.deployment_id}><Td><Link className="font-medium hover:text-accent" to={`/deployments/${r.deployment_id}`}>{r.vendor_name}</Link><div className="text-xs text-ink-3">{r.model_name} · {r.label}</div></Td>
              <Td>{r.run_id ? <Link to={`/runs/${r.run_id}`}><StateBadge state={r.verdict} /></Link> : <span className="text-xs text-ink-3">never run</span>}</Td>
              <Td className="mono">{pct(r.accuracy?.value)}</Td><Td>{r.drift_state ? <StateBadge state={r.drift_state} /> : "—"}</Td><Td>{r.quant_class ? <StateBadge state={r.quant_class} /> : "—"}</Td>
              <Td className="mono">{r.ttft_p50 ? `${num(+r.ttft_p50)} ms` : "—"}</Td><Td className="mono">{r.availability == null ? "—" : pct(+r.availability, 0)}</Td><Td className="text-xs text-ink-3">{ago(r.finished_at)}</Td></Tr>))}
            {!d.latest.length && <tr><Td colSpan={8} className="py-10 text-center text-ink-3">No deployments yet. <Link className="text-accent" to="/vendors">Register a vendor</Link> to begin.</Td></tr>}</tbody></Table>
      </Card>
      <div className="mb-6 grid grid-cols-3 gap-6">
        <Card className="col-span-2"><CardHeader title="Quality trend" hint="Benchmark accuracy per verification run (Wilson 95% interval when a single deployment is shown)" />
          <CardBody><TrendChart points={d.trend.map((t: any) => ({ at: t.created_at, value: t.value, low: t.ci_low, high: t.ci_high, n: t.n, series: multi ? t.label : "accuracy" }))} /></CardBody></Card>
        <Card><CardHeader title="Degradation incidents" right={<Link to="/alerts" className="text-xs text-accent">All</Link>} />
          <CardBody className="space-y-3">{d.incidents.map((a: any) => (<div key={a.id} className="border-b border-line-soft pb-3 last:border-0"><div className="flex items-center gap-2"><StateBadge state={a.severity} /><span className="text-xs text-ink-3">{ago(a.created_at)}</span></div>
            <p className="mt-1.5 text-[13px] font-medium">{a.title}</p><p className="text-xs text-ink-3">{a.vendor_name} · {a.deployment_label}</p></div>))}{!d.incidents.length && <p className="text-xs text-ink-3">No incidents recorded.</p>}</CardBody></Card>
      </div>
      <div className="grid grid-cols-2 gap-6">
        <Card><CardHeader title="Recent deployment changes" hint="New observable-configuration snapshots" /><CardBody>{d.changes.map((s: any) => <div key={s.id} className="flex justify-between border-b border-line-soft py-2 text-[13px] last:border-0"><Link to={`/deployments/${s.deployment_id}`} className="hover:text-accent">{s.vendor_name} · {s.label}</Link><span className="text-xs text-ink-3">{ago(s.created_at)}</span></div>)}{!d.changes.length && <p className="text-xs text-ink-3">No configuration changes detected.</p>}</CardBody></Card>
        <Card><CardHeader title="Verification history" right={<Link to="/history" className="text-xs text-accent">All</Link>} /><CardBody>{d.history.map((r: any) => <div key={r.id} className="flex items-center justify-between border-b border-line-soft py-2 text-[13px] last:border-0"><Link to={`/runs/${r.id}`} className="hover:text-accent">{r.vendor_name} · {r.label}</Link><span className="flex items-center gap-3"><StateBadge state={r.verdict ?? r.status} /><span className="w-16 text-right text-xs text-ink-3">{ago(r.queued_at)}</span></span></div>)}</CardBody></Card>
      </div>
    </>
  );
}
