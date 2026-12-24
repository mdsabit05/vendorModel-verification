import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";

export const Card = ({ className, ...p }: HTMLAttributes<HTMLDivElement>) => <div className={cn("rounded-card border border-line bg-surface", className)} {...p} />;
export const CardHeader = ({ title, hint, right, className }: { title: ReactNode; hint?: ReactNode; right?: ReactNode; className?: string }) => (
  <div className={cn("flex items-start justify-between gap-4 px-5 pt-4 pb-3", className)}>
    <div><h3 className="text-[13px] font-semibold tracking-tight">{title}</h3>{hint && <p className="mt-0.5 text-xs text-ink-3">{hint}</p>}</div>
    {right}
  </div>
);
export const CardBody = ({ className, ...p }: HTMLAttributes<HTMLDivElement>) => <div className={cn("px-5 pb-5", className)} {...p} />;
export const Stat = ({ label, value, sub, mono = true }: { label: string; value: ReactNode; sub?: ReactNode; mono?: boolean }) => (
  <div><div className="eyebrow">{label}</div><div className={cn("mt-1 text-2xl font-semibold tracking-tight", mono && "mono")}>{value}</div>{sub && <div className="mt-0.5 text-xs text-ink-3">{sub}</div>}</div>
);
