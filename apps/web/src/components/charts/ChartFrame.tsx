import { BarChart3, Table2 } from "lucide-react";
import { useState, type ReactNode } from "react";

/** Wraps a chart with a "table view" toggle so no value is color- or pointer-only. */
export function ChartFrame({ chart, columns, rows, legend }: { chart: ReactNode; columns: string[]; rows: (string | number | null)[][]; legend?: ReactNode }) {
  const [table, setTable] = useState(false);
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <div className="flex flex-wrap items-center gap-4 text-xs text-ink-2">{legend}</div>
        <button onClick={() => setTable((t) => !t)} className="flex cursor-pointer items-center gap-1.5 text-xs text-ink-3 hover:text-ink" aria-pressed={table}>
          {table ? <BarChart3 size={13} /> : <Table2 size={13} />}{table ? "Chart" : "Table"}
        </button>
      </div>
      {table ? (
        <div className="max-h-64 overflow-auto"><table className="w-full text-xs"><thead><tr>{columns.map((c) => <th key={c} className="eyebrow border-b border-line px-2 py-1.5 text-left">{c}</th>)}</tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j} className="mono border-b border-line-soft px-2 py-1.5">{v ?? "—"}</td>)}</tr>)}</tbody></table></div>
      ) : chart}
    </div>
  );
}
export const Swatch = ({ color, label }: { color: string; label: string }) => <span className="flex items-center gap-1.5"><i className="inline-block h-2.5 w-2.5 rounded-[3px]" style={{ background: color }} />{label}</span>;
