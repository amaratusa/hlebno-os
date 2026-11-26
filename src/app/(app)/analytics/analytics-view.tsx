"use client";

import { ChartNoAxesCombined } from "lucide-react";
import { EmptyState, Metric, PageHeader, Pill, Section } from "@/components/kit/page";
import { BarsChart } from "@/components/charts/charts";
import { formatBp, formatRub } from "@/lib/money";
import { formatDate, formatMonth } from "@/lib/dates";

interface Data {
  period: { from: string; to: string };
  sales?: { months: { month: string; kop: number }[]; forecastNextKop: number | null; hasData: boolean; categories: { name: string; kop: number }[];
    byOutlet: { id: string; name: string; status: string; netKop: number; checks: number; avgCheckKop: number | null; returnsKop: number }[] };
  purchases?: { name: string; kop: number; orders: number }[];
  production?: { name: string; planned: number; actual: number; defect: number; defectBp: number | null; planBp: number | null }[];
}

export function AnalyticsView({ data }: { data: Data }) {
  const s = data.sales;
  const empty = !s?.hasData && !data.purchases?.length && !data.production?.length;
  const ytd = s?.months.reduce((a, m) => a + m.kop, 0) ?? 0;
  return (
    <>
      <PageHeader title="Аналитика сети" description={`Факт за ${formatDate(data.period.from)} — ${formatDate(data.period.to)} по данным системы. Прогноз отмечен отдельно и рассчитан как скользящее среднее трёх последних полных месяцев.`} />
      {empty ? (
        <Section padded><EmptyState icon={<ChartNoAxesCombined />} title="Данных для аналитики пока нет" description="Аналитика строится по продажам, закупкам и производству. Загрузите отчёты кассы или начните вести производство и закупки." /></Section>
      ) : (
        <div className="space-y-4">
          {s && (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Metric label="Выручка за 12 мес." value={formatRub(ytd)} tone="olive" hint="факт" />
                <Metric label="Текущий месяц" value={formatRub(s.months.at(-1)?.kop ?? 0)} hint="факт, неполный месяц" />
                <Metric label="Прогноз на следующий месяц" value={s.forecastNextKop === null ? "—" : formatRub(s.forecastNextKop)} empty={s.forecastNextKop === null}
                  hint={s.forecastNextKop === null ? "нужно ≥ 3 полных месяцев продаж" : "прогноз, не факт"} />
                <Metric label="Точек с продажами" value={String(s.byOutlet.filter((o) => o.checks > 0).length)} />
              </div>
              <Section padded title="Выручка по месяцам">
                <BarsChart data={s.months.map((m) => ({ label: formatMonth(m.month).replace(/ \d{4}$/, ""), v: m.kop }))} bars={[{ key: "v", name: "Выручка", color: "var(--chart-1)" }]} height={240} />
              </Section>
              <Section title="Сравнение точек">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="text-xs text-muted-foreground"><tr className="border-b">
                      <th className="px-3 py-2 text-left font-medium">Точка</th><th className="px-3 py-2 text-right font-medium">Выручка</th><th className="px-3 py-2 text-right font-medium">Чеков</th>
                      <th className="px-3 py-2 text-right font-medium">Средний чек</th><th className="hidden px-3 py-2 text-right font-medium sm:table-cell">Возвраты</th>
                    </tr></thead>
                    <tbody>
                      {s.byOutlet.map((o) => (
                        <tr key={o.id} className="border-b last:border-0">
                          <td className="px-3 py-2">{o.name}</td><td className="num px-3 py-2 text-right">{formatRub(o.netKop)}</td><td className="num px-3 py-2 text-right">{o.checks}</td>
                          <td className="num px-3 py-2 text-right">{o.avgCheckKop === null ? "—" : formatRub(o.avgCheckKop)}</td><td className="num hidden px-3 py-2 text-right sm:table-cell">{formatRub(o.returnsKop)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Section>
            </>
          )}
          <div className="grid gap-4 lg:grid-cols-2">
            {data.production && (
              <Section padded title="Производство: выполнение плана и брак">
                {data.production.length === 0 ? <p className="text-sm text-muted-foreground">Выпусков ещё не было.</p> : (
                  <ul className="divide-y text-sm">
                    {data.production.map((p) => (
                      <li key={p.name} className="flex flex-wrap items-center justify-between gap-2 py-2">
                        <span>{p.name}</span>
                        <span className="flex items-center gap-1.5"><span className="num text-muted-foreground">{p.actual} шт · план {formatBp(p.planBp)}</span>
                          <Pill tone={p.defectBp !== null && p.defectBp > 300 ? "danger" : "neutral"}>брак {formatBp(p.defectBp)}</Pill></span>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
            )}
            {data.purchases && (
              <Section padded title="Закупки по поставщикам" description="Принятые заявки за 12 месяцев.">
                {data.purchases.length === 0 ? <p className="text-sm text-muted-foreground">Принятых закупок нет.</p> : (
                  <ul className="divide-y text-sm">
                    {data.purchases.map((p) => <li key={p.name} className="flex justify-between gap-2 py-2"><span>{p.name} <span className="text-xs text-muted-foreground">· заявок {p.orders}</span></span><span className="num">{formatRub(p.kop)}</span></li>)}
                  </ul>
                )}
              </Section>
            )}
            {s && s.categories.length > 0 && (
              <Section padded title="Категории (12 мес.)">
                <ul className="divide-y text-sm">{s.categories.map((c) => <li key={c.name} className="flex justify-between gap-2 py-2"><span>{c.name}</span><span className="num">{formatRub(c.kop)}</span></li>)}</ul>
              </Section>
            )}
          </div>
        </div>
      )}
    </>
  );
}
