"use client";

import { useCallback, useEffect, useState } from "react";
import { Section } from "@/components/kit/page";
import { api } from "@/lib/api-client";
import { formatDate } from "@/lib/dates";
import { cn } from "@/lib/utils";

interface Stat { count: number; avg: number | null; distribution: Record<string, number> }
interface Report {
  scope: "outlet" | "personal"; from: string; to: string;
  total: Stat; byDay: (Stat & { date: string })[]; byCashier: (Stat & { userId: string; name: string })[];
}

const FACES = ["😡", "🙁", "😐", "🙂", "😍"];
const avgTxt = (v: number | null) => (v == null ? "—" : v.toFixed(2).replace(".", ","));
const tone = (v: number | null) => (v == null ? "text-muted-foreground" : v >= 4.5 ? "text-olive" : v >= 3.5 ? "text-foreground" : "text-destructive");

/**
 * Оценки покупателей с экрана покупателя.
 * Руководитель видит точку, кассиров и дни. Продавец (personal) — только свои оценки.
 */
export function RatingsSection({ personal = false, className }: { personal?: boolean; className?: string }) {
  const [days, setDays] = useState(30);
  const [r, setR] = useState<Report | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async (d: number) => {
    try {
      const to = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
      const from = new Date(Date.now() + 3 * 3600_000 - (d - 1) * 86_400_000).toISOString().slice(0, 10);
      setR(await api<Report>("GET", `/pos/ratings?from=${from}&to=${to}${personal ? "&mine=1" : ""}`));
      setFailed(false);
    } catch { setFailed(true); }
  }, [personal]);
  useEffect(() => { const t = setTimeout(() => void load(days), 0); return () => clearTimeout(t); }, [days, load]);

  if (failed) return null;
  const max = Math.max(1, ...(r ? Object.values(r.total.distribution) : [1]));
  const dayMax = 5;
  return (
    <Section className={className} title={personal ? "Оценки покупателей моих продаж" : "Оценки покупателей"} padded
      description={personal ? "Покупатель ставит смайлик на экране покупателя после оплаты. Здесь только ваши оценки." : "Покупатели ставят смайлик на экране покупателя после оплаты. Шкалы 3 и 5 смайликов приведены к пяти баллам."}
      actions={<select aria-label="Период" className="h-8 rounded-lg border bg-background px-2 text-xs" value={days} onChange={(e) => setDays(Number(e.target.value))}><option value={7}>7 дней</option><option value={30}>30 дней</option><option value={90}>90 дней</option></select>}>
      {!r ? <div className="h-24 animate-pulse rounded-lg bg-muted" /> : r.total.count === 0 ? (
        <p className="text-sm text-muted-foreground">Оценок за период пока нет. Они появятся, когда покупатели начнут отвечать на экране покупателя.</p>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[14rem_1fr]" data-testid="ratings-report">
          <div>
            <div className="text-xs text-muted-foreground">Средняя оценка</div>
            <div className={cn("num text-4xl font-semibold tracking-tight", tone(r.total.avg))}>{avgTxt(r.total.avg)}<span className="text-lg font-normal text-muted-foreground"> / 5</span></div>
            <div className="text-xs text-muted-foreground">{r.total.count} оценок · {formatDate(r.from)} — {formatDate(r.to)}</div>
            <div className="mt-3 grid gap-1">
              {[5, 4, 3, 2, 1].map((k) => (
                <div key={k} className="flex items-center gap-2 text-xs">
                  <span className="w-5 text-base leading-none">{FACES[k - 1]}</span>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted"><div className={cn("h-full rounded-full", k >= 4 ? "bg-olive" : k === 3 ? "bg-warning" : "bg-destructive")} style={{ width: `${(r.total.distribution[k] / max) * 100}%` }} /></div>
                  <span className="num w-7 text-right text-muted-foreground">{r.total.distribution[k]}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="grid min-w-0 gap-4">
            {!personal && r.byCashier.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="text-left text-xs text-muted-foreground"><th className="pb-1 font-normal">Кассир</th><th className="pb-1 text-right font-normal">Оценок</th><th className="pb-1 text-right font-normal">Средняя</th></tr></thead>
                  <tbody>{r.byCashier.map((c) => <tr key={c.userId} className="border-t"><td className="py-1.5">{c.name}</td><td className="num py-1.5 text-right">{c.count}</td><td className={cn("num py-1.5 text-right font-medium", tone(c.avg))}>{avgTxt(c.avg)}</td></tr>)}</tbody>
                </table>
              </div>
            )}
            <div>
              <div className="mb-1.5 text-xs text-muted-foreground">По дням</div>
              <div className="flex items-end gap-1 overflow-x-auto pb-1" style={{ minHeight: "5.5rem" }}>
                {r.byDay.slice(-30).map((d) => (
                  <div key={d.date} className="flex min-w-[1.5rem] flex-1 flex-col items-center gap-1" title={`${formatDate(d.date)}: ${avgTxt(d.avg)} · ${d.count} оц.`}>
                    <span className="num text-[10px] text-muted-foreground">{avgTxt(d.avg)}</span>
                    <div className="flex h-14 w-full items-end"><div className={cn("w-full rounded-t", (d.avg ?? 0) >= 4.5 ? "bg-olive" : (d.avg ?? 0) >= 3.5 ? "bg-olive/60" : "bg-destructive/70")} style={{ height: `${((d.avg ?? 0) / dayMax) * 100}%` }} /></div>
                    <span className="num text-[10px] text-muted-foreground">{d.date.slice(8)}.{d.date.slice(5, 7)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </Section>
  );
}
