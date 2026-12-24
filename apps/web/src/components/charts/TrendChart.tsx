import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartFrame, Swatch } from "./ChartFrame";

const COLORS = ["#338ced", "#e76624", "#00a888"]; // validated categorical slots 1-3 (dark)
export interface TrendPoint { at: string; value: number; low?: number | null; high?: number | null; n?: number | null; series: string }

/** Benchmark accuracy over time. One series -> shows its 95% CI band; several -> lines only (<=3 so all-pairs CVD-safe). */
export function TrendChart({ points, height = 220 }: { points: TrendPoint[]; height?: number }) {
  const names = [...new Set(points.map((p) => p.series))].slice(0, 3);
  const times = [...new Set(points.map((p) => p.at))].sort();
  const data = times.map((t) => {
    const row: Record<string, any> = { t: new Date(t).getTime() };
    names.forEach((n) => { const p = points.find((x) => x.at === t && x.series === n); if (p) { row[n] = p.value * 100; if (names.length === 1) { row.band = [(p.low ?? p.value) * 100, (p.high ?? p.value) * 100]; row.n = p.n; } } });
    return row;
  });
  if (!data.length) return <Empty text="No scored runs yet" height={height} />;
  const single = names.length === 1;
  return (
    <ChartFrame
      legend={names.length > 1 ? names.map((n, i) => <Swatch key={n} color={COLORS[i]!} label={n} />) : <Swatch color={COLORS[0]!} label="Benchmark accuracy (95% CI band)" />}
      columns={["Time", "Series", "Accuracy", "CI low", "CI high", "n"]}
      rows={points.map((p) => [new Date(p.at).toLocaleString(), p.series, `${(p.value * 100).toFixed(1)}%`, p.low != null ? `${(p.low * 100).toFixed(1)}%` : null, p.high != null ? `${(p.high * 100).toFixed(1)}%` : null, p.n ?? null])}
      chart={
        <ResponsiveContainer width="100%" height={height}>
          <ComposedChart data={data} margin={{ top: 6, right: 12, left: -12, bottom: 0 }}>
            <CartesianGrid stroke="#2c2d2f" strokeDasharray="2 4" vertical={false} />
            <XAxis dataKey="t" type="number" scale="time" domain={["dataMin", "dataMax"]} tick={{ fill: "#77787b", fontSize: 11 }} axisLine={false} tickLine={false} tickFormatter={(t) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" })} />
            <YAxis domain={[0, 100]} tick={{ fill: "#77787b", fontSize: 11 }} axisLine={false} tickLine={false} tickFormatter={(v) => `${v}%`} />
            <Tooltip cursor={{ stroke: "#77787b", strokeDasharray: "3 3" }} content={({ active, payload, label }) => active && payload?.length ? (
              <div className="rounded-md border border-line bg-raised px-3 py-2 text-xs shadow-xl"><div className="text-ink-3">{new Date(label as number).toLocaleString()}</div>
                {payload.filter((p) => p.dataKey !== "band").map((p) => <div key={String(p.dataKey)} className="mono mt-1"><span style={{ color: p.color }}>●</span> {String(p.dataKey)}: {Number(p.value).toFixed(1)}%</div>)}
                {single && payload[0]?.payload?.n && <div className="mt-1 text-ink-3">n = {payload[0].payload.n}</div>}</div>) : null} />
            {single && <Area dataKey="band" stroke="none" fill={COLORS[0]} fillOpacity={0.14} isAnimationActive={false} />}
            {names.map((n, i) => <Line key={n} dataKey={n} stroke={COLORS[i]} strokeWidth={2} dot={{ r: 4, fill: "#191919", stroke: COLORS[i], strokeWidth: 2 }} activeDot={{ r: 6 }} connectNulls isAnimationActive={false} />)}
          </ComposedChart>
        </ResponsiveContainer>
      }
    />
  );
}

export const Empty = ({ text, height = 140 }: { text: string; height?: number }) => (
  <div className="flex items-center justify-center rounded-md border border-dashed border-line text-xs text-ink-3" style={{ height }}>{text}</div>
);
