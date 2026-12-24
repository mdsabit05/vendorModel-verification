import { AlertOctagon, AlertTriangle, CheckCircle2, CircleDashed, HelpCircle, ShieldCheck, TrendingUp, WifiOff, Eye, FileText } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

type Tone = "ok" | "warn" | "bad" | "crit" | "info" | "mute";
const tone: Record<Tone, string> = {
  ok: "text-ok bg-[#3fb7681a] border-[#3fb76833]", warn: "text-warn bg-[#e0a5261a] border-[#e0a52633]", bad: "text-bad bg-[#ee6a5f1a] border-[#ee6a5f33]",
  crit: "text-crit bg-[#ff4d5e22] border-[#ff4d5e55]", info: "text-info bg-[#7aa7e61a] border-[#7aa7e633]", mute: "text-ink-2 bg-raised border-line",
};
export const Pill = ({ tone: t = "mute", icon, children, className }: { tone?: Tone; icon?: ReactNode; children: ReactNode; className?: string }) => (
  <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap", tone[t], className)}>{icon}{children}</span>
);

/** States always carry an icon + label (never color alone). */
const STATE: Record<string, [Tone, ReactNode]> = {
  CONSISTENT: ["ok", <CheckCircle2 size={12} />], HEALTHY: ["ok", <CheckCircle2 size={12} />], HIGH: ["ok", <ShieldCheck size={12} />], NORMAL: ["ok", <CheckCircle2 size={12} />],
  VERIFIED: ["ok", <ShieldCheck size={12} />], IMPROVED: ["ok", <TrendingUp size={12} />], IMPROVEMENT: ["ok", <TrendingUp size={12} />],
  DEGRADED: ["crit", <AlertOctagon size={12} />], CONFIRMED_DEGRADATION: ["crit", <AlertOctagon size={12} />], INCONSISTENT: ["bad", <AlertTriangle size={12} />], LOW: ["bad", <AlertTriangle size={12} />],
  POTENTIAL_DEGRADATION: ["warn", <AlertTriangle size={12} />], IMPAIRED: ["warn", <AlertTriangle size={12} />], MEDIUM: ["warn", <CircleDashed size={12} />], BEHAVIORALLY_SUSPECTED: ["warn", <Eye size={12} />],
  INCONCLUSIVE: ["info", <HelpCircle size={12} />], VENDOR_DECLARED: ["info", <FileText size={12} />], UNKNOWN: ["mute", <HelpCircle size={12} />],
  UNREACHABLE: ["crit", <WifiOff size={12} />],
  completed: ["ok", <CheckCircle2 size={12} />], running: ["info", <CircleDashed size={12} className="animate-spin" />], queued: ["mute", <CircleDashed size={12} />], failed: ["bad", <AlertOctagon size={12} />], cancelled: ["mute", <CircleDashed size={12} />],
  critical: ["crit", <AlertOctagon size={12} />], high: ["bad", <AlertTriangle size={12} />], medium: ["warn", <AlertTriangle size={12} />], low: ["info", <HelpCircle size={12} />], info: ["mute", <HelpCircle size={12} />],
  open: ["warn", <AlertTriangle size={12} />], acknowledged: ["mute", <CheckCircle2 size={12} />],
};
export const StateBadge = ({ state, label }: { state?: string | null; label?: string }) => {
  if (!state) return <Pill>no data</Pill>;
  const [t, icon] = STATE[state] ?? ["mute", null];
  return <Pill tone={t} icon={icon}>{label ?? state.replaceAll("_", " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}</Pill>;
};
