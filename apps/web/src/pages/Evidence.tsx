import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { PageHead } from "@/layouts/AppLayout";
import { Card, CardHeader } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/form";
import { Pill } from "@/components/ui/badge";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { useGet } from "@/services/api";
import { short } from "@/lib/utils";

const JsonBlock = ({ label, value }: { label: string; value: unknown }) => value === undefined || value === null ? null : (
  <div><div className="eyebrow mb-1.5">{label}</div><pre className="mono max-h-72 overflow-auto rounded-md border border-line bg-bg p-3 text-[11px] leading-relaxed whitespace-pre-wrap break-all text-ink-2">{typeof value === "string" ? value : JSON.stringify(value, null, 2)}</pre></div>
);

export default function EvidenceExplorer() {
  const [sp, setSp] = useSearchParams();
  const runId = sp.get("runId") ?? "", record = sp.get("record");
  const [method, setMethod] = useState(""), [role, setRole] = useState(""), [onlyFail, setOnlyFail] = useState(false);
  const { data: runs } = useGet<any[]>("/api/runs?limit=100");
  const q = runId ? `/api/runs/${runId}/probes?limit=200${method ? `&method=${method}` : ""}${role ? `&role=${role}` : ""}${onlyFail ? "&ok=false" : ""}` : null;
  const { data: list } = useGet<any>(q);
  const { data: rec } = useGet<any>(record ? `/api/evidence/probes/${record}` : null);
  const r = rec?.record;
  return (
    <>
      <PageHead title="Evidence explorer" sub="Raw prompts, responses, headers, usage, logprobs and errors exactly as collected. Nothing here can be edited." />
      <div className="mb-5 grid grid-cols-4 gap-4">
        <Field label="Run" className="col-span-2"><Select value={runId} onChange={(e) => setSp(e.target.value ? { runId: e.target.value } : {})}><option value="">Select a run…</option>{runs?.filter((x) => x.status === "completed").map((x) => <option key={x.id} value={x.id}>{x.vendorName} · {x.deploymentLabel} · {new Date(x.queuedAt).toLocaleString()} · {x.verdict}</option>)}</Select></Field>
        <Field label="Method"><Select value={method} onChange={(e) => setMethod(e.target.value)}><option value="">All</option>{["benchmark", "quantization", "similarity", "performance", "drift", "integrity"].map((m) => <option key={m}>{m}</option>)}</Select></Field>
        <Field label="Role"><Select value={role} onChange={(e) => setRole(e.target.value)}><option value="">All</option>{["target", "reference", "judge", "meta"].map((m) => <option key={m}>{m}</option>)}</Select></Field>
        <label className="col-span-4 flex items-center gap-2 text-xs text-ink-2"><input type="checkbox" className="accent-[#338ced]" checked={onlyFail} onChange={(e) => setOnlyFail(e.target.checked)} />Only failed requests</label>
      </div>
      <div className="grid grid-cols-5 gap-6">
        <Card className="col-span-2"><CardHeader title="Records" hint={list ? `${list.total} total` : "choose a run"} />
          <div className="max-h-[70vh] overflow-auto"><Table><thead><tr><Th>Probe</Th><Th>Item</Th><Th>Role</Th><Th>ms</Th></tr></thead>
            <tbody>{list?.rows.map((x: any) => (
              <Tr key={x.id} className={`cursor-pointer ${x.recordId === record ? "bg-[#1f2a38]" : ""}`} onClick={() => setSp({ runId, record: x.recordId })}><Td><span className="text-[12px]">{x.method}/{x.probe}</span>{!x.ok && <Pill tone="bad" className="ml-2">error</Pill>}</Td><Td className="mono text-[11px]">{x.itemId ?? "—"}</Td><Td className="text-[11px] text-ink-3">{x.role}</Td><Td className="mono text-[11px]">{x.latencyMs ? Math.round(x.latencyMs) : "—"}</Td></Tr>))}</tbody></Table></div></Card>
        <Card className="col-span-3"><CardHeader title={r ? `${r.method}/${r.probe} ${r.itemId ?? ""}` : "Record"} hint={r && <span className="mono">{r.id} · probe v{r.probeVersion} · {r.startedAt}</span>} />
          <div className="max-h-[70vh] space-y-4 overflow-auto px-5 pb-5">
            {!r && <p className="text-xs text-ink-3">Select a record to inspect its raw evidence.</p>}
            {r && <>
              <div className="flex flex-wrap gap-2"><Pill>{r.role}</Pill><Pill>{r.source}</Pill>{r.response && <Pill tone={r.response.status < 300 ? "ok" : "bad"}>HTTP {r.response.status}</Pill>}{r.latencyMs != null && <Pill>{Math.round(r.latencyMs)} ms</Pill>}{r.stream?.ttftMs != null && <Pill>TTFT {Math.round(r.stream.ttftMs)} ms</Pill>}{r.attempts > 1 && <Pill tone="warn">{r.attempts} attempts</Pill>}</div>
              {r.error && <JsonBlock label="Error" value={r.error} />}
              <JsonBlock label="Request" value={r.request} /><JsonBlock label="Generated text" value={r.text} /><JsonBlock label="Usage" value={r.usage} />
              <JsonBlock label="Ground truth / checker" value={r.item} /><JsonBlock label="Response headers" value={r.response?.headers} /><JsonBlock label="Raw response body" value={r.response?.body} /><JsonBlock label="Meta data" value={r.data} />
            </>}
          </div></Card>
      </div>
      <p className="mt-4 text-[11px] text-ink-3">Run <span className="mono">{short(runId, 8)}</span></p>
    </>
  );
}
