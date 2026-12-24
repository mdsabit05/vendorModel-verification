import { Check } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { PageHead } from "@/layouts/AppLayout";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select } from "@/components/ui/form";
import { Pill, StateBadge } from "@/components/ui/badge";
import { useGet, usePost } from "@/services/api";
import { when } from "@/lib/utils";

export default function Alerts() {
  const [status, setStatus] = useState("open"), [sev, setSev] = useState("");
  const { data } = useGet<any[]>(`/api/alerts?${status ? `status=${status}&` : ""}${sev ? `severity=${sev}` : ""}`, { refetchMs: 10000 });
  const ack = usePost();
  return (
    <>
      <PageHead title="Alerts" sub="Raised only after confirmation tests. Each alert is also delivered to configured webhooks." right={<div className="flex gap-2"><Select className="w-36" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option><option value="open">Open</option><option value="acknowledged">Acknowledged</option></Select><Select className="w-36" value={sev} onChange={(e) => setSev(e.target.value)}><option value="">Any severity</option>{["critical", "high", "medium", "low"].map((s) => <option key={s}>{s}</option>)}</Select></div>} />
      <div className="space-y-4">{(data ?? []).map((a) => (
        <Card key={a.id} className="p-5"><div className="flex items-start justify-between gap-4"><div><div className="flex items-center gap-2.5"><StateBadge state={a.severity} /><h3 className="text-sm font-semibold">{a.title}</h3><Pill>{a.type.replaceAll("_", " ")}</Pill></div>
          <p className="mt-1.5 text-xs text-ink-3">{a.vendorName} · {a.modelName} · {a.deploymentLabel} · {when(a.createdAt)}</p></div>
          <div className="flex items-center gap-2">{a.runId && <Link to={`/runs/${a.runId}`}><Button size="sm">Verification run</Button></Link>}{a.status === "open" ? <Button size="sm" onClick={() => ack.mutate({ path: `/api/alerts/${a.id}/acknowledge` })}><Check size={13} />Acknowledge</Button> : <StateBadge state="acknowledged" />}</div></div>
          <p className="mt-3 text-[13px] text-ink-2">{a.change}</p>
          <div className="mt-3 grid grid-cols-2 gap-4"><div><div className="eyebrow mb-1">Previous</div><pre className="mono max-h-28 overflow-auto rounded border border-line bg-bg p-2 text-[11px] whitespace-pre-wrap text-ink-2">{JSON.stringify(a.previous, null, 1)}</pre></div><div><div className="eyebrow mb-1">Current</div><pre className="mono max-h-28 overflow-auto rounded border border-line bg-bg p-2 text-[11px] whitespace-pre-wrap text-ink-2">{JSON.stringify(a.current, null, 1)}</pre></div></div>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] text-ink-3">Evidence: {a.evidence?.slice(0, 5).map((r: string) => <Link key={r} className="mono rounded bg-raised px-1.5 py-0.5 text-info hover:underline" to={`/evidence?runId=${a.runId}&record=${r}`}>{r.slice(0, 8)}</Link>)}{!a.evidence?.length && "see run"}
            <span className="ml-auto">Webhooks: {a.deliveries?.length ? a.deliveries.map((d: any) => `${d.name}: ${d.status}`).join(", ") : "none configured"}</span></div></Card>))}
        {!data?.length && <Card className="py-14 text-center text-sm text-ink-3">No alerts match.</Card>}</div>
    </>
  );
}
