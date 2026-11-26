"use client";

import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatRub } from "@/lib/money";

const axis = { fontSize: 11, fill: "var(--muted-foreground)" };

function shortRub(kop: number) {
  const rub = kop / 100;
  const abs = Math.abs(rub);
  if (abs >= 1_000_000) return `${(rub / 1_000_000).toLocaleString("ru-RU", { maximumFractionDigits: 1 })} млн`;
  if (abs >= 1_000) return `${(rub / 1_000).toLocaleString("ru-RU", { maximumFractionDigits: 0 })} тыс`;
  return rub.toLocaleString("ru-RU");
}

function TooltipBox({ active, payload, label }: { active?: boolean; payload?: { name: string; value: number; color: string }[]; label?: string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border bg-popover px-3 py-2 text-xs shadow-md">
      <div className="mb-1 font-medium">{label}</div>
      {payload.map((p) => (
        <div key={p.name} className="flex items-center gap-2">
          <span className="size-2 rounded-sm" style={{ background: p.color }} />
          <span className="text-muted-foreground">{p.name}</span>
          <span className="num ml-auto font-medium">{formatRub(p.value)}</span>
        </div>
      ))}
    </div>
  );
}

export function BarsChart({ data, bars, height = 240, xKey = "label", layout = "horizontal" }: {
  data: Record<string, string | number>[];
  bars: { key: string; name: string; color: string }[];
  height?: number;
  xKey?: string;
  layout?: "horizontal" | "vertical";
}) {
  const vertical = layout === "vertical";
  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout={layout} margin={{ top: 8, right: 8, bottom: 0, left: vertical ? 8 : 0 }} barGap={2}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={vertical} horizontal={!vertical} />
          {vertical ? (
            <>
              <XAxis type="number" tickFormatter={shortRub} tick={axis} axisLine={false} tickLine={false} />
              <YAxis type="category" dataKey={xKey} tick={axis} axisLine={false} tickLine={false} width={150} />
            </>
          ) : (
            <>
              <XAxis dataKey={xKey} tick={axis} axisLine={false} tickLine={false} />
              <YAxis tickFormatter={shortRub} tick={axis} axisLine={false} tickLine={false} width={56} />
            </>
          )}
          <Tooltip content={<TooltipBox />} cursor={{ fill: "var(--muted)", opacity: 0.6 }} />
          {bars.length > 1 && <Legend iconType="square" iconSize={8} wrapperStyle={{ fontSize: 11 }} />}
          {bars.map((b) => (
            <Bar key={b.key} dataKey={b.key} name={b.name} fill={b.color} radius={vertical ? [0, 3, 3, 0] : [3, 3, 0, 0]} maxBarSize={28} animationDuration={500} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
