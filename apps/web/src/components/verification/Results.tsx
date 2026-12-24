import { Link } from "react-router-dom";
import { StateBadge, Pill } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { cn, num, pct, short } from "@/lib/utils";

export const VERDICT_BLURB: Record<string, string> = {
  CONSISTENT: "No significant change from the approved baseline; deployment matches its declaration.",
  DEGRADED: "Quality degradation was reproduced in confirmation rounds.",
  INCONSISTENT: "The deployment contradicts its declared configuration.",
  INCONCLUSIVE: "Not enough evidence to decide (e.g. no approved baseline yet).",
  UNREACHABLE: "The endpoint did not answer.",
};

/** The four verdict dimensions are shown side by side and never merged into one score. */
export function VerdictPanel({ verdict }: { verdict: any }) {
  if (!verdict) return null;
  const dims = Object.values(verdict.dimensions) as any[];
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-4 border-b border-line px-5 py-4">
        <div className="eyebrow">Verdict</div><StateBadge state={verdict.overall} />
        <p className="text-[13px] text-ink-2">{verdict.overallReasons?.[0] ?? VERDICT_BLURB[verdict.overall]}</p>
      </div>
      <div className="grid grid-cols-2 divide-x divide-line-soft lg:grid-cols-4">
        {dims.map((d) => (
          <div key={d.label} className="space-y-2 p-5"><div className="eyebrow">{d.label}</div><StateBadge state={d.state} />
            <p className="text-xs leading-relaxed text-ink-2">{d.summary}</p></div>
        ))}
      </div>
    </Card>
  );
}

const KV = ({ k, v, mono = true }: { k: string; v: React.ReactNode; mono?: boolean }) => (
  <div className="flex items-baseline justify-between gap-4 border-b border-line-soft py-2 text-[13px]"><span className="text-ink-2">{k}</span><span className={cn("text-right", mono && "mono")}>{v}</span></div>
);
export const Big = ({ l, v, s }: { l: string; v: React.ReactNode; s?: React.ReactNode }) => <div><div className="eyebrow">{l}</div><div className="mono mt-1 text-xl font-semibold">{v}</div>{s && <div className="mt-0.5 text-[11px] text-ink-3">{s}</div>}</div>;

export const Findings = ({ list }: { list: any[] }) => {
  const shown = (list ?? []).filter((f) => f.severity !== "info"), infos = (list ?? []).filter((f) => f.severity === "info");
  return (
    <div className="space-y-2">
      {shown.map((f) => (
        <div key={f.id} className="rounded-md border border-line bg-bg px-4 py-3"><div className="flex items-center gap-2"><StateBadge state={f.severity} /><span className="text-[13px] font-medium">{f.title}</span></div>
          <p className="mt-1.5 text-xs leading-relaxed text-ink-2">{f.detail}</p>
          {!!f.evidenceRefs?.length && <div className="mt-2 flex flex-wrap gap-1.5">{f.evidenceRefs.slice(0, 6).map((r: string) => <Link key={r} to={`/evidence?record=${r}`} className="mono rounded bg-raised px-1.5 py-0.5 text-[10px] text-info hover:underline">{short(r)}</Link>)}</div>}
        </div>
      ))}
      {infos.map((f) => <p key={f.id} className="px-1 text-xs text-ink-3">ⓘ <b className="font-medium text-ink-2">{f.title}.</b> {f.detail}</p>)}
      {!list?.length && <p className="text-xs text-ink-3">No findings.</p>}
    </div>
  );
};

export function BenchmarkPanel({ a, items }: { a: any; items?: any[] }) {
  const m = a?.metrics; if (!m?.accuracy) return <p className="text-sm text-ink-3">{a?.summary ?? "Not run."}</p>;
  const wrong = (items ?? []).filter((i) => i.pass === false);
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-4 gap-6"><Big l="Overall accuracy" v={pct(m.accuracy.value)} s={`95% CI ${pct(m.accuracy.low, 0)}–${pct(m.accuracy.high, 0)}`} /><Big l="Correct / scored" v={`${m.correct}/${m.n}`} s={`${m.errored} errored · ${m.unscored} unscored`} /><Big l="Deterministic share" v={pct(m.deterministicShare, 0)} s="rest judged by LLM" /><Big l="Samples/item" v={m.samplesPerItem} /></div>
      {items && <div><div className="eyebrow mb-2">Incorrect items</div>
        {wrong.length ? <ul className="space-y-1">{wrong.map((i) => <li key={i.recordId} className="text-xs"><Link className="mono text-info hover:underline" to={`/evidence?record=${i.recordId}`}>{i.itemId}</Link> <span className="text-ink-3">— {i.detail}</span></li>)}</ul> : <p className="text-xs text-ink-3">None.</p>}</div>}
    </div>
  );
}

export function QuantPanel({ a }: { a: any }) {
  const m = a?.metrics; if (!m?.evidenceClass) return <p className="text-sm text-ink-3">{a?.summary ?? "Not run."}</p>;
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3"><StateBadge state={m.evidenceClass} /><span className="text-sm text-ink-2">{m.declared ? <>Declared: <span className="mono">{m.declared}</span></> : "Nothing declared"}</span></div>
      <ul className="space-y-1.5 text-[13px] text-ink-2">{m.rationale?.map((r: string, i: number) => <li key={i}>• {r}</li>)}</ul>
      {m.inspectedBasis?.length > 0 && <div><div className="eyebrow mb-1">Inspection basis</div>{m.inspectedBasis.map((b: string) => <p key={b} className="mono text-xs text-ink-2">{b}</p>)}</div>}
      <KV k="Behavioral divergence from reference (mean JS)" v={m.behavior?.meanJs != null ? `${m.behavior.meanJs.toFixed(3)} (threshold ${m.behavior.threshold})` : "not measured"} />
      <KV k="Reference checkpoint dtype" v={m.referenceCheckpointDtype ?? "—"} />
      {m.hashChecks?.map((h: any) => <KV key={h.file} k={`Hash: ${h.file}`} v={<Pill tone={h.status === "match" ? "ok" : h.status === "mismatch" ? "bad" : "mute"}>{h.status}</Pill>} />)}
    </div>
  );
}

export function SimilarityPanel({ a }: { a: any }) {
  const m = a?.metrics; if (!m || a.status === "skipped") return <p className="text-sm text-ink-3">Not run.</p>;
  return (
    <div className="space-y-4"><p className="text-[13px] text-ink-2">{a.summary}</p>
      <div className="grid grid-cols-4 gap-6"><Big l="Exact match" v={pct(m.exact?.exactMatch, 0)} s={`normalized ${pct(m.exact?.normalizedMatch, 0)}`} /><Big l="Semantic" v={num(m.semantic?.mean, 3)} s={m.semantic?.measure} /><Big l="First-token JS" v={num(m.oneToken?.meanJs, 3)} s={`top-1 agree ${pct(m.oneToken?.top1Agreement, 0)}`} /><Big l="Tokenizer mismatches" v={m.tokenizer?.mismatches ?? "—"} s={`of ${m.tokenizer?.compared ?? "—"} strings`} /></div>
      <KV k="Reference source" v={m.referenceSource} /><KV k="Determinism @T=0 (distinct/runs), target" v={m.determinism?.target ? `${m.determinism.target.distinct}/${m.determinism.target.runs}` : "—"} />
      <KV k="Reasoning traces (target / reference)" v={`${pct(m.reasoning?.target?.reasoningShare, 0)} / ${pct(m.reasoning?.reference?.reasoningShare, 0)}`} /><KV k="Token accounting issues" v={`${m.tokenAccounting?.issues?.length ?? 0} of ${m.tokenAccounting?.checked ?? 0}`} />
    </div>
  );
}

export function IntegrityPanel({ a }: { a: any }) {
  const checks = a?.metrics?.checks; if (!checks) return <p className="text-sm text-ink-3">{a?.summary ?? "Not run."}</p>;
  const tone = (s: string) => (s === "pass" ? "ok" : s === "fail" ? "bad" : s === "warn" ? "warn" : "mute") as any;
  return (
    <div><p className="mb-3 text-[13px] text-ink-2">{a.summary}</p>
      <div className="divide-y divide-line-soft rounded-md border border-line">{checks.map((c: any) => (
        <div key={c.id} className="grid grid-cols-[170px_70px_1fr] items-start gap-4 px-4 py-2.5 text-[13px]"><span>{c.label}</span><Pill tone={tone(c.status)}>{c.status}</Pill><span className="text-xs text-ink-2">{c.detail}</span></div>))}</div>
      <p className="mono mt-3 text-[11px] text-ink-3">snapshot {short(a.metrics.snapshotDigest, 16)}</p></div>
  );
}

export function DriftPanel({ a }: { a: any }) {
  const m = a?.metrics; if (!m?.state) return <p className="text-sm text-ink-3">{a?.summary ?? "Not run."}</p>;
  const q = m.dimensions?.quality;
  const rows: [string, boolean | null | undefined][] = [["Tokenizer", m.dimensions.tokenizer?.changed], ["Behavioral fingerprint", m.dimensions.behavioral?.changed], ["Reasoning", m.dimensions.reasoning?.changed], ["Deployment config", m.dimensions.configuration?.deploymentChanged], ["Quantization disclosure", m.dimensions.configuration?.quantDisclosureChanged]];
  return (
    <div className="space-y-4"><div className="flex items-center gap-3"><StateBadge state={m.state} /><span className="text-xs text-ink-3">{m.historyLength} prior runs · {m.hasBaseline ? "baseline approved" : "no baseline"}</span></div>
      <ul className="space-y-1 text-[13px] text-ink-2">{m.reasons.map((r: string, i: number) => <li key={i}>• {r}</li>)}</ul>
      {q?.available && <div className="grid grid-cols-4 gap-6"><Big l="Baseline" v={pct(q.baselineAccuracy)} /><Big l="Current" v={pct(q.currentAccuracy)} /><Big l="Change" v={`${q.diff >= 0 ? "+" : ""}${(q.diff * 100).toFixed(1)} pts`} s={`p(degraded)=${q.pDegraded?.toFixed(4)}`} /><Big l="Confirmation rounds" v={q.confirmations?.length ?? 0} s={q.confirmations?.map((c: any) => `${(c.accuracy * 100).toFixed(0)}%`).join(", ")} /></div>}
      <div className="grid grid-cols-2 gap-x-8">{rows.map(([k, v]) => <KV key={k} mono={false} k={`${k} drift`} v={v === null || v === undefined ? <Pill>no history</Pill> : v ? <Pill tone="bad">changed</Pill> : <Pill tone="ok">unchanged</Pill>} />)}</div>
    </div>
  );
}

export function PerformancePanel({ a, Bars }: { a: any; Bars: React.ComponentType<{ stat?: any; unit: string }> }) {
  const m = a?.metrics; if (!m || a.status === "skipped") return <p className="text-sm text-ink-3">Not run.</p>;
  if (a.status === "unreachable") return <p className="text-sm text-bad">{a.summary}</p>;
  return (
    <div className="space-y-5"><div className="grid grid-cols-4 gap-6"><Big l="Availability" v={pct(m.availability, 0)} s={`${m.failed} failed · ${m.timeouts} timeouts`} /><Big l="Tokens/s (p50)" v={num(m.tokensPerSecond?.p50, 1)} /><Big l="Throughput" v={m.throughput ? `${num(m.throughput.tokensPerSecond, 1)} tok/s` : "—"} s={m.throughput ? `${m.throughput.concurrency} concurrent` : ""} /><Big l="Context retrieval" v={pct(m.contextAccuracy, 0)} s={m.cost ? `run cost $${m.cost.totalUsd.toFixed(5)}` : "no pricing set"} /></div>
      <div className="grid grid-cols-3 gap-8"><div><div className="eyebrow mb-2">TTFT</div><Bars stat={m.ttftMs} unit="ms" /></div><div><div className="eyebrow mb-2">Total latency</div><Bars stat={m.totalLatencyMs} unit="ms" /></div><div><div className="eyebrow mb-2">TPOT</div><Bars stat={m.tpotMs} unit="ms" /></div></div>
    </div>
  );
}
