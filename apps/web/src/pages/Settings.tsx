import { Trash2 } from "lucide-react";
import { useState } from "react";
import { PageHead } from "@/layouts/AppLayout";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/form";
import { Pill } from "@/components/ui/badge";
import { useGet, usePost } from "@/services/api";
import { ALERT_TYPES, SEVERITIES } from "@vv/shared-types";

export default function Settings() {
  const { data: s } = useGet<any>("/api/settings");
  const { data: hooks } = useGet<any[]>("/api/notifications");
  const m = usePost();
  const [f, setF] = useState({ name: "", url: "", secret: "", minSeverity: "medium" });
  const [test, setTest] = useState<Record<string, string>>({});
  return (
    <>
      <PageHead title="Settings" sub="Webhook notifications, AI-assist configuration and service health." />
      <div className="grid grid-cols-2 gap-6">
        <Card><CardHeader title="Service status" /><CardBody className="space-y-2.5 text-[13px]">
          {[["PostgreSQL", s?.services.database], ["Redis / BullMQ", s?.services.redis]].map(([k, v]) => <div key={k as string} className="flex justify-between"><span>{k}</span><Pill tone={v ? "ok" : "bad"}>{v ? "connected" : "down"}</Pill></div>)}
          <div className="flex justify-between"><span>LLM judge</span><Pill tone={s?.ai.judge ? "ok" : "mute"}>{s?.ai.judge ? "configured" : "not configured — subjective items unscored"}</Pill></div>
          <div className="flex justify-between"><span>Embedding model</span><Pill tone={s?.ai.embeddings ? "ok" : "mute"}>{s?.ai.embeddings ? "configured" : "lexical fallback"}</Pill></div>
          <div className="flex justify-between"><span>Read-only alerts API token</span><Pill tone={s?.alertsApiToken ? "ok" : "mute"}>{s?.alertsApiToken ? "enabled" : "disabled"}</Pill></div>
          <div className="flex justify-between"><span>Registration</span><Pill>closed</Pill></div>
          <p className="border-t border-line pt-3 text-[11px] text-ink-3">AI settings are environment variables on the server (JUDGE_*, EMBEDDING_*) so keys never pass through the browser. Signed in as <span className="mono">{s?.user?.email}</span>.</p></CardBody></Card>
        <Card><CardHeader title="Add webhook" hint="Alerts POST a JSON event signed with HMAC-SHA256 (x-vv-signature over `timestamp.body`)" />
          <CardBody><form className="grid grid-cols-2 gap-4" onSubmit={async (e) => { e.preventDefault(); await m.mutateAsync({ path: "/api/notifications", body: { name: f.name, url: f.url, secret: f.secret || undefined, minSeverity: f.minSeverity, alertTypes: [...ALERT_TYPES] } }); setF({ name: "", url: "", secret: "", minSeverity: "medium" }); }}>
            <Field label="Name"><Input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
            <Field label="Minimum severity"><Select value={f.minSeverity} onChange={(e) => setF({ ...f, minSeverity: e.target.value })}>{SEVERITIES.map((x) => <option key={x}>{x}</option>)}</Select></Field>
            <Field label="Webhook URL" className="col-span-2"><Input type="url" required value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} placeholder="https://" /></Field>
            <Field label="Signing secret" hint="Min 8 chars. Stored encrypted." className="col-span-2"><Input type="password" minLength={8} value={f.secret} onChange={(e) => setF({ ...f, secret: e.target.value })} autoComplete="off" /></Field>
            {m.error && <p className="col-span-2 text-xs text-bad" role="alert">{(m.error as Error).message}</p>}
            <div className="col-span-2 flex justify-end"><Button variant="primary" disabled={m.isPending}>Add webhook</Button></div></form></CardBody></Card>
        <Card className="col-span-2"><CardHeader title="Webhooks" />
          <div className="divide-y divide-line-soft">{(hooks ?? []).map((h) => (
            <div key={h.id} className="flex items-center justify-between gap-4 px-5 py-3 text-[13px]"><div><div className="font-medium">{h.name} {h.hasSecret && <Pill tone="ok" className="ml-2">signed</Pill>}</div><div className="mono text-xs text-ink-3">{h.url} · ≥ {h.minSeverity}</div></div>
              <div className="flex items-center gap-2">{test[h.id] && <span className="text-xs text-ink-2">{test[h.id]}</span>}<Button size="sm" onClick={async () => { const r = await m.mutateAsync({ path: `/api/notifications/${h.id}/test` }); setTest({ ...test, [h.id]: `${r.status}${r.httpStatus ? ` (${r.httpStatus})` : ""}` }); }}>Send test</Button>
                <Button size="icon" variant="ghost" aria-label={`Delete ${h.name}`} onClick={() => m.mutate({ path: `/api/notifications/${h.id}`, method: "del" })}><Trash2 size={14} /></Button></div></div>))}
            {!hooks?.length && <p className="px-5 py-8 text-center text-xs text-ink-3">No webhooks configured. Alerts remain available via the dashboard and GET /api/alerts.</p>}</div></Card>
      </div>
    </>
  );
}
