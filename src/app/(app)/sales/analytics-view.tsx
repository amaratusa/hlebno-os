"use client";

import Link from "next/link";
import { ShoppingBag } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, Metric, PageHeader, Pill, Section } from "@/components/kit/page";
import { PeriodPicker } from "@/components/kit/period-picker";
import { BarsChart } from "@/components/charts/charts";
import { formatBp, formatRub } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import { formatQty, PAYMENT_METHOD_LABELS } from "@/lib/labels";

interface Data {
  period: { from: string; to: string; days: number };
  revenueKop: number; returnsKop: number; netKop: number; discountsKop: number; checks: number; avgCheckKop: number | null; grossProfitKop: number | null;
  byOutlet: { id: string; kop: number; name: string }[]; byHour: number[]; byWeekday: number[]; byDay: { date: string; kop: number }[];
  byPayment: { method: keyof typeof PAYMENT_METHOD_LABELS; kop: number }[]; byCategory: { name: string; kop: number }[];
  byProduct: { key: string; name: string; qtyMilli: number; amountKop: number; costKop: number | null }[];
  abcxyz: { key: string; name: string; amountKop: number; abc: string; xyz: string | null }[] | null; hasData: boolean;
  prepayments?: { receivedKop: number; receivedCashKop: number; receivedCardKop: number; refundedKop: number; offsetKop: number; count: number; heldKop: number; heldOrders: number };
}
const WD = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const C1 = "var(--chart-1)";

/** Предоплаты по заказам: деньги приняты, но выручкой станут при выдаче заказа. */
function PrepaymentsBlock({ p }: { p: NonNullable<Data["prepayments"]> }) {
  if (!p.count && !p.heldKop && !p.refundedKop && !p.offsetKop) return null;
  return (
    <Section padded title="Предоплаты по заказам" description="Не входят в выручку: она признаётся при выдаче заказа (окончательный расчёт на кассе)">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Metric label="Принято за период" value={formatRub(p.receivedKop)} hint={`${p.count} чек. · нал. ${formatRub(p.receivedCashKop)} · карта ${formatRub(p.receivedCardKop)}`} />
        <Metric label="Зачтено при выдаче" value={formatRub(p.offsetKop)} hint="вошло в выручку" tone="olive" />
        <Metric label="Возвращено" value={formatRub(p.refundedKop)} hint="отмены и переплата" />
        <Metric label="Лежит в кассе сейчас" value={formatRub(p.heldKop)} hint={`${p.heldOrders} невыданных заказов`} tone={p.heldKop ? "warning" : "default"} />
      </div>
    </Section>
  );
}

interface ModifiersData { items: { optionId: string | null; groupName: string; name: string; qty: number; revenueKop: number }[]; totalQty: number; revenueKop: number }

/** Продажи по модификаторам кассы: сколько раз выбрано и сколько выручки дали надбавки. */
function ModifiersBlock({ m }: { m: ModifiersData }) {
  if (!m.items.length) return null;
  return (
    <Section padded title="Модификаторы" description="Молоко, сиропы, добавки по чекам кассы за вычетом возвратов. Выручка от надбавок — до скидок на чек.">
      <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Metric label="Выбрано добавок" value={m.totalQty.toLocaleString("ru-RU")} />
        <Metric label="Выручка от надбавок" value={formatRub(m.revenueKop)} tone="olive" />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-1.5 pr-3 font-medium">Группа</th><th className="py-1.5 pr-3 font-medium">Вариант</th><th className="py-1.5 pr-3 text-right font-medium">Раз выбрано</th><th className="py-1.5 text-right font-medium">Выручка от надбавок</th></tr></thead>
          <tbody>
            {m.items.map((r) => (
              <tr key={r.optionId ?? `${r.groupName}|${r.name}`} className="border-b last:border-0">
                <td className="py-1.5 pr-3 text-muted-foreground">{r.groupName}</td><td className="py-1.5 pr-3">{r.name}</td>
                <td className="num py-1.5 pr-3 text-right">{r.qty.toLocaleString("ru-RU")}</td><td className="num py-1.5 text-right">{formatRub(r.revenueKop)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

export function AnalyticsView({ data, period, outletScoped, modifiers }: { data: Data; period: { from: string; to: string }; outletScoped: boolean; modifiers?: ModifiersData }) {
  return (
    <>
      <PageHeader
        title="Продажи"
        description={`Факт по загруженным чекам за ${formatDate(period.from)} — ${formatDate(period.to)}${outletScoped ? " · выбранная точка" : " · все точки"}. Источник: импорт отчётов кассы, ручной ввод, интеграции.`}
        actions={<PeriodPicker from={period.from} to={period.to} />}
      />
      {!data.hasData ? (
        <div className="space-y-4">
        {data.prepayments && <PrepaymentsBlock p={data.prepayments} />}
        <Section padded>
          <EmptyState icon={<ShoppingBag />} title="Продаж за период нет" description="Загрузите отчёт кассы (CSV/XLSX) или внесите продажи вручную во вкладке «Чеки». После подключения iiko или Saby данные будут поступать автоматически."
            action={<Button size="sm" asChild><Link href="/sales/receipts">Перейти к чекам</Link></Button>} />
        </Section>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Metric label="Выручка (нетто)" value={formatRub(data.netKop)} tone="olive" hint={data.returnsKop ? `возвраты ${formatRub(data.returnsKop)}` : "без возвратов"} />
            <Metric label="Чеков" value={data.checks.toLocaleString("ru-RU")} hint={`${data.period.days} дн.`} />
            <Metric label="Средний чек" value={data.avgCheckKop === null ? "—" : formatRub(data.avgCheckKop)} />
            <Metric label="Скидки" value={formatRub(data.discountsKop)} />
            <Metric label="Валовая прибыль" value={data.grossProfitKop === null ? "—" : formatRub(data.grossProfitKop)} empty={data.grossProfitKop === null}
              hint={data.grossProfitKop === null ? "нет себестоимости части позиций" : data.netKop ? `маржа ${formatBp(Math.round((data.grossProfitKop * 10000) / data.netKop))}` : undefined} />
          </div>
          {data.prepayments && <PrepaymentsBlock p={data.prepayments} />}
          {modifiers && <ModifiersBlock m={modifiers} />}
          <Section padded title="Выручка по дням">
            <BarsChart data={data.byDay.map((d) => ({ label: formatDate(d.date).slice(0, 5), v: d.kop }))} bars={[{ key: "v", name: "Выручка", color: C1 }]} height={220} />
          </Section>
          <div className="grid gap-4 lg:grid-cols-2">
            <Section padded title="По часам" description="Время по Москве">
              <BarsChart data={data.byHour.map((v, h) => ({ label: String(h), v })).filter((x, i) => x.v > 0 || (i >= 7 && i <= 21))} bars={[{ key: "v", name: "Выручка", color: C1 }]} height={200} />
            </Section>
            <Section padded title="По дням недели">
              <BarsChart data={data.byWeekday.map((v, i) => ({ label: WD[i], v }))} bars={[{ key: "v", name: "Выручка", color: C1 }]} height={200} />
            </Section>
          </div>
          <div className="grid gap-4 lg:grid-cols-3">
            <Section padded title="Категории">
              <Breakdown rows={data.byCategory.map((c) => ({ name: c.name, kop: c.kop }))} />
            </Section>
            <Section padded title="Способы оплаты">
              <Breakdown rows={data.byPayment.map((p) => ({ name: PAYMENT_METHOD_LABELS[p.method] ?? p.method, kop: p.kop }))} />
            </Section>
            <Section padded title="Точки">
              <Breakdown rows={data.byOutlet.map((o) => ({ name: o.name, kop: o.kop }))} />
            </Section>
          </div>
          <Section title="Товары" description="Выручка, количество и маржинальность по позициям чеков.">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-xs text-muted-foreground"><tr className="border-b">
                  <th className="px-3 py-2 text-left font-medium">Товар</th><th className="px-3 py-2 text-right font-medium">Кол-во</th>
                  <th className="px-3 py-2 text-right font-medium">Выручка</th><th className="hidden px-3 py-2 text-right font-medium sm:table-cell">Маржа</th>
                </tr></thead>
                <tbody>
                  {data.byProduct.slice(0, 50).map((p) => (
                    <tr key={p.key} className="border-b last:border-0">
                      <td className="px-3 py-2">{p.name}</td>
                      <td className="num px-3 py-2 text-right">{formatQty(p.qtyMilli)}</td>
                      <td className="num px-3 py-2 text-right">{formatRub(p.amountKop)}</td>
                      <td className="num hidden px-3 py-2 text-right sm:table-cell">{p.costKop !== null && p.amountKop > 0 ? formatBp(Math.round(((p.amountKop - p.costKop) * 10000) / p.amountKop)) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
          <Section padded title="ABC / XYZ-анализ" description="ABC — вклад в выручку (A — 80%, B — 15%, C — 5%). XYZ — стабильность недельного спроса (X — стабильный, Z — нерегулярный).">
            {data.abcxyz === null ? (
              <p className="text-sm text-muted-foreground">Недостаточно данных: для корректного анализа нужно не меньше 30 чеков и периода от 28 дней. Сейчас: {data.checks} чеков, {data.period.days} дн.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {data.abcxyz.map((r) => (
                  <span key={r.key} className="inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-sm">
                    <Pill tone={r.abc === "A" ? "olive" : r.abc === "B" ? "info" : "neutral"}>{r.abc}{r.xyz ?? ""}</Pill>{r.name}
                  </span>
                ))}
              </div>
            )}
          </Section>
        </div>
      )}
    </>
  );
}

function Breakdown({ rows }: { rows: { name: string; kop: number }[] }) {
  const total = rows.reduce((s, r) => s + Math.max(0, r.kop), 0);
  if (!rows.length) return <p className="text-sm text-muted-foreground">Нет данных</p>;
  return (
    <ul className="space-y-2 text-sm">
      {rows.map((r) => (
        <li key={r.name}>
          <div className="flex justify-between gap-2"><span className="truncate">{r.name}</span><span className="num">{formatRub(r.kop)}</span></div>
          <div className="mt-1 h-1.5 rounded-full bg-muted"><div className="h-1.5 rounded-full bg-olive" style={{ width: `${total ? Math.max(2, (Math.max(0, r.kop) / total) * 100) : 0}%` }} /></div>
        </li>
      ))}
    </ul>
  );
}
