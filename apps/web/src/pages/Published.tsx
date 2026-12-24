import { Fingerprint, LogOut, Printer } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, NavLink, Outlet, useParams } from "react-router-dom";
import { cn } from "@/lib/utils";
import { PageHead } from "@/layouts/AppLayout";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Pill } from "@/components/ui/badge";
import { api, useGet } from "@/services/api";
import { when } from "@/lib/utils";

/** What a signed-in viewer sees. `base` is where these pages are mounted ("" for viewers, "/published" inside the admin app). */
export function PublishedList({ base = "" }: { base?: string }) {
  const { data, isLoading } = useGet<any[]>("/api/public/reports?limit=100");
  return (
    <>
      <PageHead title="Published reports" sub="Independent test summaries of model deployments: how accurate, fast and reliable each one was, and what to watch out for." />
      <PublicTabs base={base} />
      {isLoading && <p className="text-sm text-ink-3">Loading…</p>}
      {!isLoading && !data?.length && <Card className="p-10 text-center text-sm text-ink-3">No reports have been published yet.</Card>}
      <ReportCards base={base} reports={data ?? []} />
    </>
  );
}

const TONE: Record<string, "ok" | "info" | "bad" | "crit"> = { ok: "ok", info: "info", bad: "bad", crit: "crit" };
const StatusPill = ({ s }: { s: { label: string; tone: string } }) => <Pill tone={TONE[s.tone] ?? "mute"}>{s.label}</Pill>;

function ReportCards({ base, reports }: { base: string; reports: any[] }) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {reports.map((r) => {
        const key = (r.summary?.facts ?? []).slice(0, 3);
        return (
          <Link key={r.runId} to={`${base}/r/${r.runId}`} className="block">
            <Card className="h-full p-5 transition-colors hover:border-accent">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0"><div className="truncate text-[15px] font-semibold">{r.title || `${r.vendorName} · ${r.modelName}`}</div>
                  <div className="mt-0.5 truncate text-xs text-ink-3">{r.title ? `${r.vendorName} · ${r.modelName} · ` : ""}{r.deploymentLabel}</div></div>
                {r.summary && <StatusPill s={r.summary.status} />}
              </div>
              {key.length > 0 && <dl className="mt-4 grid grid-cols-3 gap-3">{key.map((f: any) => <div key={f.label}><dd className="mono text-[15px] font-semibold">{f.value}</dd><dt className="mt-0.5 text-[11px] text-ink-3">{f.label}</dt></div>)}</dl>}
              {r.note && <p className="mt-3 line-clamp-2 text-xs italic text-ink-3">{r.note}</p>}
              <div className="mt-4 text-[11px] text-ink-3">Published {when(r.publishedAt)}</div>
            </Card>
          </Link>
        );
      })}
    </div>
  );
}

/** Tabs shared by the viewer shell and the admin "Public view". */
export function PublicTabs({ base = "" }: { base?: string }) {
  const tabs = [{ to: base || "/", label: "Reports", end: true }, { to: `${base}/vendors`, label: "Vendors" }, { to: `${base}/models`, label: "Models" }];
  return (
    <nav className="mb-6 flex gap-1 border-b border-line print:hidden">
      {tabs.map((t) => <NavLink key={t.to} to={t.to} end={t.end} className={({ isActive }) => cn("-mb-px border-b-2 px-3 py-2 text-[13px]", isActive ? "border-accent text-ink" : "border-transparent text-ink-3 hover:text-ink")}>{t.label}</NavLink>)}
    </nav>
  );
}

function Directory({ kind, base }: { kind: "vendors" | "models"; base: string }) {
  const { data, isLoading } = useGet<any[]>(`/api/public/${kind}`);
  const one = kind === "vendors" ? "vendor" : "model";
  return (
    <>
      <PageHead title={kind === "vendors" ? "Vendors" : "Models"} sub={`${kind === "vendors" ? "Vendors" : "Models"} with at least one published verification report.`} />
      <PublicTabs base={base} />
      {isLoading && <p className="text-sm text-ink-3">Loading…</p>}
      {!isLoading && !data?.length && <Card className="p-10 text-center text-sm text-ink-3">Nothing published yet.</Card>}
      <div className="grid gap-4 md:grid-cols-2">
        {(data ?? []).map((g) => (
          <Link key={g.id} to={`${base}/${kind}/${g.id}`} className="block">
            <Card className="h-full p-5 transition-colors hover:border-accent">
              <div className="flex items-start justify-between gap-3"><div className="min-w-0"><div className="truncate text-[15px] font-semibold">{g.name}</div>
                <div className="mt-0.5 truncate text-xs text-ink-3">{g.related.join(", ")}</div></div><StatusPill s={g.latestStatus} /></div>
              <div className="mt-4 text-[11px] text-ink-3">{g.reportCount} published report{g.reportCount === 1 ? "" : "s"} for this {one} · latest {when(g.latestPublishedAt)}</div>
            </Card>
          </Link>
        ))}
      </div>
    </>
  );
}
export const PublicVendors = ({ base = "" }: { base?: string }) => <Directory kind="vendors" base={base} />;
export const PublicModels = ({ base = "" }: { base?: string }) => <Directory kind="models" base={base} />;

function DirectoryDetail({ kind, base }: { kind: "vendors" | "models"; base: string }) {
  const { id } = useParams();
  const { data, error } = useGet<any>(`/api/public/${kind}/${id}`);
  if (error) return <><p className="text-sm text-bad">Not found. It may have no published reports.</p><Link className="text-sm text-accent" to={`${base}/${kind}`}>← Back</Link></>;
  if (!data) return <p className="text-sm text-ink-3">Loading…</p>;
  return (
    <>
      <Link className="mb-4 inline-block text-xs text-ink-3 hover:text-ink" to={`${base}/${kind}`}>← All {kind}</Link>
      <PageHead title={data.name} sub={`${data.reports.length} published report${data.reports.length === 1 ? "" : "s"}`} />
      <ReportCards base={base} reports={data.reports} />
    </>
  );
}
export const PublicVendorDetail = ({ base = "" }: { base?: string }) => <DirectoryDetail kind="vendors" base={base} />;
export const PublicModelDetail = ({ base = "" }: { base?: string }) => <DirectoryDetail kind="models" base={base} />;

const BAR_TONE = (v: number) => (v >= 0.9 ? "bg-ok" : v >= 0.7 ? "bg-warn" : "bg-bad");

export function PublishedView({ base = "" }: { base?: string }) {
  const { runId } = useParams();
  const { data, error } = useGet<any>(`/api/public/reports/${runId}`);
  if (error) return <><p className="text-sm text-bad">This report is not available. It may have been unpublished.</p><Link className="text-sm text-accent" to={base || "/"}>← All reports</Link></>;
  if (!data) return <p className="text-sm text-ink-3">Loading…</p>;
  const sm = data.summary;
  return (
    <>
      <Link className="mb-4 inline-block text-xs text-ink-3 hover:text-ink print:hidden" to={base || "/"}>← All reports</Link>
      <PageHead title={data.title || `${data.vendorName} · ${data.modelName}`}
        sub={`${data.title ? `${data.vendorName} · ${data.modelName} · ` : ""}${data.deploymentLabel} · tested ${when(data.finishedAt)}`}
        right={<Button className="print:hidden" onClick={() => window.print()}><Printer size={14} />Print / PDF</Button>} />

      <Card className="mb-6 max-w-4xl p-6 print:max-w-none">
        <div className="eyebrow mb-2">Bottom line</div>
        <div className={cn("text-2xl font-semibold tracking-tight", { ok: "text-ok", info: "text-info", bad: "text-bad", crit: "text-crit" }[sm.status.tone as string])}>{sm.status.label}</div>
        <p className="mt-2 max-w-2xl text-[14px] leading-relaxed text-ink-2">{sm.status.blurb}</p>
        {data.note && <p className="mt-4 border-t border-line-soft pt-3 text-[13px] text-ink-2">{data.note}</p>}
      </Card>

      {sm.facts.length > 0 && (
        <div className="mb-6 grid max-w-4xl grid-cols-2 gap-4 sm:grid-cols-3 print:max-w-none">
          {sm.facts.map((f: any) => <Card key={f.label} className="p-4"><div className="eyebrow">{f.label}</div><div className="mono mt-2 text-xl font-semibold">{f.value}</div><div className="mt-1 text-xs text-ink-3">{f.detail}</div></Card>)}
        </div>
      )}

      {sm.topics.length > 0 && (
        <Card className="mb-6 max-w-4xl p-6 print:max-w-none">
          <div className="eyebrow mb-4">Accuracy by topic</div>
          <div className="space-y-2.5">{sm.topics.map((t: any) => (
            <div key={t.name} className="flex items-center gap-3 text-[13px]"><span className="w-28 shrink-0 capitalize text-ink-2">{t.name}</span>
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-raised"><div className={cn("h-full rounded-full", BAR_TONE(t.value))} style={{ width: `${Math.round(t.value * 100)}%` }} /></div>
              <span className="mono w-10 shrink-0 text-right text-ink-2">{Math.round(t.value * 100)}%</span></div>))}</div>
        </Card>
      )}

      {sm.concerns.length > 0 && (
        <Card className="mb-6 max-w-4xl p-6 print:max-w-none">
          <div className="eyebrow mb-3">Things to be aware of</div>
          <ul className="space-y-2">{sm.concerns.map((c: any) => <li key={c.title} className="flex items-center gap-3 text-[13px]"><Pill tone={c.severity === "medium" ? "warn" : "bad"}>{c.severity === "critical" ? "Critical" : c.severity === "high" ? "Important" : "Minor"}</Pill><span className="text-ink-2">{c.title}</span></li>)}</ul>
        </Card>
      )}

      <p className="max-w-4xl text-xs leading-relaxed text-ink-3 print:max-w-none">This is a summary of automated tests run on the date shown. Results describe how this deployment behaved in those tests and are not a guarantee of future behaviour.</p>
    </>
  );
}

/** Minimal shell for viewer accounts: no access to the admin console. */
export function ViewerLayout({ user }: { user: { name: string; email: string } }) {
  const qc = useQueryClient();
  return (
    <div className="flex h-full flex-col print:block print:h-auto">
      <header className="flex shrink-0 items-center justify-between border-b border-line bg-rail px-6 py-3.5 print:hidden">
        <Link to="/" className="flex items-center gap-2.5"><Fingerprint size={20} className="text-accent" /><span className="text-[13px] font-semibold tracking-tight">Vendor Verification</span><span className="eyebrow !text-[10px]">Published reports</span></Link>
        <div className="flex items-center gap-3 text-xs text-ink-3"><span className="hidden sm:inline">{user.name}</span>
          <button aria-label="Sign out" className="cursor-pointer hover:text-ink" onClick={async () => { await api.auth.signOut(); qc.clear(); location.href = "/"; }}><LogOut size={15} /></button></div>
      </header>
      <main className="min-w-0 flex-1 overflow-y-auto print:overflow-visible"><div className="mx-auto max-w-[1100px] px-6 py-8 print:max-w-none print:p-0"><Outlet /></div></main>
    </div>
  );
}
