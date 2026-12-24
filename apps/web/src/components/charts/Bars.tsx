import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartFrame, Swatch } from "./ChartFrame";
import { Empty } from "./TrendChart";

const BLUE = "#338ced";

/** Category accuracy with Wilson CI shown in tooltip/table. Single series -> no legend colors needed beyond the swatch. */
export function CategoryBars({ data }: { data: Record<string, { value: number; low: number; high: number; n: number }> }) {
  const rows = Object.entries(data).map(([k, v]) => ({ name: k.replace("_", " "), v: v.value * 100, low: v.low * 100, high: v.high * 100, n: v.n }));
  if (!rows.length) return <Empty text="No category data" />;
  return (
    <ChartFrame legend={<Swatch color={BLUE} label="Accuracy (bar) · 95% CI in tooltip" />} columns={["Category", "Accuracy", "95% CI", "n"]} rows={rows.map((r) => [r.name, `${r.v.toFixed(1)}%`, `${r.low.toFixed(0)}–${r.high.toFixed(0)}%`, r.n])}
      chart={
        <ResponsiveContainer width="100%" height={Math.max(180, rows.length * 34)}>
          <BarChart data={rows} layout="vertical" margin={{ left: 8, right: 36, top: 2, bottom: 0 }} barCategoryGap={8}>
            <CartesianGrid stroke="#2c2d2f" strokeDasharray="2 4" horizontal={false} />
            <XAxis type="number" domain={[0, 100]} tick={{ fill: "#77787b", fontSize: 11 }} axisLine={false} tickLine={false} tickFormatter={(v) => `${v}%`} />
            <YAxis type="category" dataKey="name" width={86} tick={{ fill: "#a8a9ab", fontSize: 12 }} axisLine={false} tickLine={false} />
            <Tooltip cursor={{ fill: "#ffffff08" }} content={({ active, payload }) => active && payload?.[0] ? (
              <div className="mono rounded-md border border-line bg-raised px-3 py-2 text-xs shadow-xl"><div className="font-sans text-ink">{payload[0].payload.name}</div>{payload[0].payload.v.toFixed(1)}% · CI {payload[0].payload.low.toFixed(0)}–{payload[0].payload.high.toFixed(0)}% · n={payload[0].payload.n}</div>) : null} />
            <Bar dataKey="v" radius={[0, 4, 4, 0]} isAnimationActive={false} label={{ position: "right", fill: "#a8a9ab", fontSize: 11, formatter: (v: any) => `${Number(v).toFixed(0)}%` }}>
              {rows.map((_, i) => <Cell key={i} fill={BLUE} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      } />
  );
}

/** p50/p90/p95 for one metric, one hue per percentile step (sequential blue) since percentiles are ordered magnitudes. */
export function PercentileBars({ stat, unit }: { stat?: { p50: number; p90: number; p95: number } | null; unit: string }) {
  if (!stat) return <Empty text="No data" height={80} />;
  const rows = [{ k: "p50", v: stat.p50, c: "#84b9f3" }, { k: "p90", v: stat.p90, c: "#338ced" }, { k: "p95", v: stat.p95, c: "#1b64be" }];
  return (
    <div className="space-y-2">
      {rows.map((r) => (
        <div key={r.k} className="flex items-center gap-3 text-xs"><span className="mono w-8 text-ink-3">{r.k}</span>
          <div className="h-2.5 flex-1 rounded-sm bg-raised"><div className="h-full rounded-r-[4px]" style={{ width: `${Math.max(2, (r.v / stat.p95) * 100)}%`, background: r.c }} /></div>
          <span className="mono w-20 text-right">{r.v.toFixed(0)} {unit}</span></div>
      ))}
    </div>
  );
}
