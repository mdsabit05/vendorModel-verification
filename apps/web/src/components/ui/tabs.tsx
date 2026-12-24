import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { id: T; label: ReactNode; badge?: ReactNode }[] }) {
  return (
    <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-line">
      {items.map((i) => (
        <button key={i.id} role="tab" aria-selected={value === i.id} onClick={() => onChange(i.id)}
          className={cn("-mb-px flex cursor-pointer items-center gap-2 border-b-2 px-3.5 py-2.5 text-[13px] font-medium whitespace-nowrap transition-colors", value === i.id ? "border-accent text-ink" : "border-transparent text-ink-3 hover:text-ink-2")}>
          {i.label}{i.badge}
        </button>
      ))}
    </div>
  );
}
