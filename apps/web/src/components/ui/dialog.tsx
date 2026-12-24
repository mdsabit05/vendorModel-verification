import { X } from "lucide-react";
import { useEffect, type ReactNode } from "react";

export function Dialog({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/65 p-6 pt-[8vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal aria-label={title} className={`w-full ${wide ? "max-w-2xl" : "max-w-lg"} rounded-card border border-line bg-surface shadow-2xl`}>
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5"><h2 className="text-sm font-semibold">{title}</h2>
          <button onClick={onClose} aria-label="Close" className="cursor-pointer text-ink-3 hover:text-ink"><X size={16} /></button></div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}
