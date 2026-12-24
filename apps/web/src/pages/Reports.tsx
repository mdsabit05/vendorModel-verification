import { Printer, RefreshCw, Trash2 } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { PageHead } from "@/layouts/AppLayout";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { StateBadge } from "@/components/ui/badge";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { api, useGet } from "@/services/api";
import { useQueryClient } from "@tanstack/react-query";
import { when } from "@/lib/utils";

function PublishButton({ runId, published, onDone }: { runId: string; published: boolean; onDone?: () => void }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const toggle = async () => {
    setBusy(true);
    try { published ? await api.del(`/api/reports/${runId}/publish`) : await api.post(`/api/reports/${runId}/publish`, {}); await qc.invalidateQueries(); onDone?.(); }
    finally { setBusy(false); }
  };
  return <Button size="sm" variant={published ? "secondary" : "primary"} disabled={busy} onClick={toggle}>{published ? "Unpublish" : "Publish"}</Button>;
}

/** Starts a fresh run on the same deployment with its current settings, then opens it. */
export function ReverifyButton({ deploymentId, size = "sm" }: { deploymentId: string; size?: "sm" | "md" }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const go = async () => {
    setBusy(true); setErr("");
    try { const r = await api.post<any>(`/api/deployments/${deploymentId}/verify`, {}); await qc.invalidateQueries(); navigate(`/runs/${r.id}`); }
    catch (e: any) { setErr(e.message || "Could not start"); setBusy(false); }
  };
  return <><Button size={size} disabled={busy} title="Run a new verification on this deployment" onClick={go}><RefreshCw size={13} className={busy ? "animate-spin" : ""} />{busy ? "Starting…" : "Reverify"}</Button>{err && <span role="alert" className="ml-2 text-xs text-bad">{err}</span>}</>;
}

function DeleteButton({ runId, label, onDone }: { runId: string; label: string; onDone?: () => void }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const confirm = async () => {
    setBusy(true); setErr("");
    try { await api.del(`/api/runs/${runId}`); setOpen(false); await qc.invalidateQueries(); onDone?.(); }
    catch (e: any) { setErr(e.message || "Delete failed"); } finally { setBusy(false); }
  };
  return (
    <>
      <Button size="sm" variant="danger" aria-label="Delete run" onClick={() => setOpen(true)}><Trash2 size={13} />Delete</Button>
      <Dialog open={open} onClose={() => !busy && setOpen(false)} title="Delete this run permanently?">
        <p className="text-[13px] text-ink-2"><span className="font-medium text-ink">{label}</span></p>
        <p className="mt-2 text-[13px] text-ink-2">This removes the run, its report, all recorded evidence and its files from the database and disk. If it was published, it disappears for viewers. It cannot be undone.</p>
        {err && <p role="alert" className="mt-3 text-xs text-bad">{err}</p>}
        <div className="mt-5 flex justify-end gap-2"><Button disabled={busy} onClick={() => setOpen(false)}>Cancel</Button><Button variant="danger" disabled={busy} onClick={confirm}>{busy ? "Deleting…" : "Delete permanently"}</Button></div>
      </Dialog>
    </>
  );
}

export function Reports() {
  const { data } = useGet<any[]>("/api/reports?limit=100");
  return (
    <>
      <PageHead title="Reports" sub="One report per verification run, private until you publish it: ten sections, every claim traceable to evidence records." />
      <Card><Table><thead><tr><Th>Generated</Th><Th>Vendor</Th><Th>Model / deployment</Th><Th>Verdict</Th><Th>Public</Th><Th><span className="sr-only">Actions</span></Th></tr></thead>
        <tbody>{(data ?? []).map((r) => <Tr key={r.runId}><Td><Link className="hover:text-accent" to={`/reports/${r.runId}`}>{when(r.finishedAt)}</Link></Td><Td>{r.vendorName}</Td><Td>{r.modelName} <span className="text-ink-3">· {r.deploymentLabel}</span></Td><Td><StateBadge state={r.verdict} /></Td><Td><PublishButton runId={r.runId} published={!!r.published} /></Td><Td><div className="flex items-center gap-2"><ReverifyButton deploymentId={r.deploymentId} /><DeleteButton runId={r.runId} label={`${r.vendorName} · ${r.modelName} · ${when(r.finishedAt)}`} /></div></Td></Tr>)}
          {!data?.length && <tr><Td colSpan={6} className="py-10 text-center text-ink-3">No reports yet.</Td></tr>}</tbody></Table></Card>
    </>
  );
}

export function ReportView() {
  const { runId } = useParams();
  const navigate = useNavigate();
  const { data } = useGet<any>(`/api/reports/${runId}`);
  const { data: list } = useGet<any[]>("/api/reports?limit=200");
  const listed = list?.find((r) => r.runId === runId);
  const published = !!listed?.published;
  if (!data) return <p className="text-sm text-ink-3">Loading…</p>;
  return (
    <>
      <PageHead title="Verification report" sub={<StateBadge state={data.verdict} />}
        right={<div className="flex gap-2 print:hidden"><PublishButton runId={runId!} published={published} />{published && <Link to={`/published/r/${runId}`}><Button>See public view</Button></Link>}<Link to={`/runs/${runId}`}><Button>Run details</Button></Link>{listed?.deploymentId && <ReverifyButton deploymentId={listed.deploymentId} size="md" />}<DeleteButton runId={runId!} label={`${data.verdict ?? "Run"} · ${when(data.finishedAt)}`} onDone={() => navigate("/reports")} /><Button onClick={() => window.print()}><Printer size={14} />Print / PDF</Button></div>} />
      <Card className="max-w-4xl p-8 print:max-w-none print:border-0 print:p-0"><div className="md"><ReactMarkdown remarkPlugins={[remarkGfm]}>{data.markdown}</ReactMarkdown></div></Card>
    </>
  );
}
