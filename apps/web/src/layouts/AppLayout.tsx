import { useQueryClient } from "@tanstack/react-query";
import { Activity, Bell, Boxes, Building2, FileText, Fingerprint, Gauge, Globe, History, LogOut, Search, Server, Zap, Settings as Cog } from "lucide-react";
import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { api, useGet } from "@/services/api";
import { cn } from "@/lib/utils";

const NAV = [
  { to: "/", label: "Dashboard", icon: Gauge, end: true }, { to: "/quick", label: "Quick verify", icon: Zap }, { to: "/vendors", label: "Vendors", icon: Building2 }, { to: "/models", label: "Models", icon: Boxes },
  { to: "/deployments", label: "Deployments", icon: Server }, { to: "/verification", label: "Verification", icon: Activity }, { to: "/history", label: "Verification history", icon: History },
  { to: "/evidence", label: "Evidence explorer", icon: Search }, { to: "/reports", label: "Reports", icon: FileText }, { to: "/published", label: "Public view", icon: Globe }, { to: "/alerts", label: "Alerts", icon: Bell }, { to: "/settings", label: "Settings", icon: Cog },
];

export function AppLayout({ user }: { user: { name: string; email: string } }) {
  const qc = useQueryClient();
  const { data: alerts } = useGet<any[]>("/api/alerts?status=open", { refetchMs: 15000 });
  const { pathname } = useLocation();
  const [seen, setSeen] = useState(() => localStorage.getItem("alerts-seen") ?? "");
  const latest = (alerts ?? []).reduce((m, a) => (String(a.createdAt) > m ? String(a.createdAt) : m), "");
  // Opening the Alerts page marks everything currently open as seen; the badge only returns for newer alerts.
  useEffect(() => {
    if (pathname.startsWith("/alerts") && latest && latest > seen) { localStorage.setItem("alerts-seen", latest); setSeen(latest); }
  }, [pathname, latest, seen]);
  const unseen = (alerts ?? []).filter((a) => String(a.createdAt) > seen).length;
  return (
    <div className="flex h-full print:block print:h-auto">
      <aside className="flex w-[232px] shrink-0 flex-col border-r border-line bg-rail print:hidden">
        <div className="flex items-center gap-2.5 px-5 py-5"><Fingerprint size={20} className="text-accent" /><div><div className="text-[13px] font-semibold leading-none tracking-tight">Vendor Verification</div><div className="eyebrow mt-1.5 !text-[10px]">Private · evidence-first</div></div></div>
        <nav className="flex-1 space-y-0.5 px-3">
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => cn("flex items-center gap-3 rounded-md px-3 py-2 text-[13px] transition-colors", isActive ? "bg-raised text-ink" : "text-ink-2 hover:bg-[#1b1c1d] hover:text-ink")}>
              <n.icon size={15} strokeWidth={1.75} /><span className="flex-1">{n.label}</span>
              {n.to === "/alerts" && unseen > 0 && <span className="mono rounded-full bg-[#ff4d5e2a] px-1.5 text-[10px] text-crit">{unseen}</span>}
            </NavLink>
          ))}
        </nav>
        <div className="border-t border-line p-3"><div className="flex items-center justify-between gap-2 rounded-md px-3 py-2"><div className="min-w-0"><div className="truncate text-xs font-medium">{user.name}</div><div className="truncate text-[11px] text-ink-3">{user.email}</div></div>
          <button aria-label="Sign out" className="cursor-pointer text-ink-3 hover:text-ink" onClick={async () => { await api.auth.signOut(); qc.clear(); location.href = "/"; }}><LogOut size={15} /></button></div></div>
      </aside>
      <main className="min-w-0 flex-1 overflow-y-auto print:overflow-visible"><div className="mx-auto max-w-[1240px] px-9 py-8 print:max-w-none print:p-0"><Outlet /></div></main>
    </div>
  );
}

export const PageHead = ({ title, sub, right }: { title: string; sub?: React.ReactNode; right?: React.ReactNode }) => (
  <header className="mb-7 flex items-end justify-between gap-6"><div><h1 className="text-[22px] font-semibold tracking-tight">{title}</h1>{sub && <p className="mt-1 max-w-2xl text-[13px] text-ink-2">{sub}</p>}</div>{right}</header>
);
