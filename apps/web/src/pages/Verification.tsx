import { Play } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { PageHead } from "@/layouts/AppLayout";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/form";
import { StateBadge } from "@/components/ui/badge";
import { METHOD_LABELS, METHODS } from "@vv/shared-types";
import { useGet, usePost } from "@/services/api";

const METHOD_BLURB: Record<string, string> = {
  benchmark: "Accuracy on a versioned suite; deterministic checks first, LLM judge only for subjective items.",
  quantization: "Metadata, quantization config, safetensors headers, hashes, runtime evidence, behavioral fingerprint.",
  similarity: "Exact / semantic / token-distribution / tokenizer / determinism / reasoning vs the reference.",
  performance: "TTFT, TPOT, tokens/s, percentiles, throughput, availability, context retrieval, cost.",
  drift: "EWMA, CUSUM and significance tests vs baseline; repeats the benchmark before confirming a drop.",
  integrity: "Model identity, catalogue, API surface, tool calling, context window, runtime disclosures.",
};

export default function Verification() {
  const nav = useNavigate();
  const { data: deps } = useGet<any[]>("/api/deployments", { refetchMs: 6000 });
  const { data: suites } = useGet<any>("/api/suites");
  const [dep, setDep] = useState(""), [suite, setSuite] = useState("core");
  const [methods, setMethods] = useState<string[]>([...METHODS]);
  const [p, setP] = useState({ samplesPerItem: 1, confirmationRounds: 2, performanceRequests: 10 });
  const run = usePost();
  const sel = deps?.find((d) => d.id === dep);
  return (
    <>
      <PageHead title="Verification" sub="Create a fixed verification plan and execute it in the background. The plan is hashed before any request is sent." />
      <div className="grid grid-cols-3 gap-6">
        <Card className="col-span-2"><CardHeader title="New verification run" />
          <CardBody className="space-y-5">
            <div className="grid grid-cols-2 gap-4">
              <Field label="Deployment"><Select value={dep} onChange={(e) => setDep(e.target.value)}><option value="">Select…</option>{deps?.map((d) => <option key={d.id} value={d.id}>{d.vendor_name} · {d.model_name} · {d.label}</option>)}</Select></Field>
              <Field label="Test suite"><Select value={suite} onChange={(e) => setSuite(e.target.value)}>{(suites?.available ?? ["core"]).map((s: string) => <option key={s}>{s}</option>)}</Select></Field>
            </div>
            {sel && !sel.approved_baseline_run_id && <p className="rounded-md border border-[#e0a52644] bg-[#e0a5261a] px-3 py-2 text-xs text-warn">This deployment has no approved baseline. The run will collect evidence, but drift detection stays inconclusive until you approve a baseline.</p>}
            <div><div className="eyebrow mb-2">Methods</div><div className="grid grid-cols-2 gap-2">{METHODS.map((m) => (
              <label key={m} className={`flex cursor-pointer gap-3 rounded-md border p-3 transition-colors ${methods.includes(m) ? "border-accent/50 bg-[#338ced10]" : "border-line"}`}>
                <input type="checkbox" className="mt-0.5 accent-[#338ced]" checked={methods.includes(m)} onChange={(e) => setMethods(e.target.checked ? [...methods, m] : methods.filter((x) => x !== m))} />
                <span><span className="block text-[13px] font-medium">{METHOD_LABELS[m]}</span><span className="text-[11px] leading-snug text-ink-3">{METHOD_BLURB[m]}</span></span></label>))}</div></div>
            <div className="grid grid-cols-3 gap-4">
              <Field label="Samples per item" hint="More samples narrow the CI"><Input type="number" min={1} max={10} value={p.samplesPerItem} onChange={(e) => setP({ ...p, samplesPerItem: +e.target.value })} /></Field>
              <Field label="Confirmation rounds" hint="Re-runs before declaring degradation"><Input type="number" min={0} max={5} value={p.confirmationRounds} onChange={(e) => setP({ ...p, confirmationRounds: +e.target.value })} /></Field>
              <Field label="Latency requests"><Input type="number" min={3} max={100} value={p.performanceRequests} onChange={(e) => setP({ ...p, performanceRequests: +e.target.value })} /></Field>
            </div>
            {run.error && <p role="alert" className="text-xs text-bad">{(run.error as Error).message}</p>}
            <div className="flex justify-end"><Button variant="primary" disabled={!dep || !methods.length || run.isPending} onClick={async () => { const r = await run.mutateAsync({ path: `/api/deployments/${dep}/verify`, body: { suiteKey: suite, methods, params: p } }); nav(`/runs/${r.id}`); }}><Play size={14} />Start verification</Button></div>
          </CardBody></Card>
        <Card><CardHeader title="What gets recorded" /><CardBody className="space-y-3 text-xs leading-relaxed text-ink-2">
          <p>Every prompt, raw response, header, usage block, logprob, timing and error is stored in an immutable evidence artifact, hashed with SHA-256.</p>
          <p>Analysis is a pure function of that artifact, so any run can be compared offline with the baseline — and flagged as incompatible if suite, revision or parameters differ.</p>
          <p>Black-box output can never establish exact weight precision; the quantization method reports evidence classes, not guesses.</p>
          <Link to="/history" className="inline-block text-accent">View verification history →</Link>
          {suites?.registered?.[0] && <div className="border-t border-line pt-3"><div className="eyebrow mb-1">Registered suites</div>{suites.registered.map((s: any) => <div key={s.key + s.version} className="mono text-[11px]">{s.key}@{s.version} · {s.manifest.itemCount} items</div>)}</div>}
        </CardBody></Card>
      </div>
    </>
  );
}
