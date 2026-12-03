/**
 * Агрегаты для AI-аналитики: только сводные числа, без персональных данных и секретов.
 */
import { db } from "../../db";
import { can, type AuthCtx } from "../../auth/context";
import { loadTxInputs } from "../finance";
import { computeBalances } from "./stock";
import { assignedOutlet } from "../../auth/outlet-scope";
import { salesLite } from "./insights";
import { mskParts, summarize } from "@/lib/calc/sales";
import { bakeRecommendations, forecastHorizon, type ProductHistory } from "@/lib/calc/forecast";
import { profitAndLoss } from "@/lib/calc/finance";
import { addDays, todayMsk } from "@/lib/dates";
import { formatRub } from "@/lib/money";

const mskStart = (d: string) => new Date(`${d}T00:00:00+03:00`);
const HOURS = [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22];

export interface DayForecast { date: string; weekdayLabel: string; forecastKop: number; samples: number }
export interface BakeRec { name: string; forecastQty: number; onHand: number; recommendQty: number; reason: string }
export interface AnalyticsBundle {
  today: string;
  periodFrom: string;
  periodTo: string;
  factsText: string;
  templateText: string;
  revenueForecast: DayForecast[];
  bake: BakeRec[];
  todayRevenueKop: number;
  weekRevenueKop: number;
}

function qty(n: number) {
  const v = Math.round(n * 10) / 10;
  return Number.isInteger(v) ? String(v) : v.toFixed(1).replace(".", ",");
}

export async function collectAnalytics(ctx: AuthCtx): Promise<AnalyticsBundle> {
  const today = todayMsk();
  const from = addDays(today, -56);
  const from14 = addDays(today, -13);
  const from7 = addDays(today, -6);
  const lines: string[] = [];
  // Управляющий видит только свою точку: остатки, списания и смены фильтруются по ней (продажи — уже в salesLite).
  const point = await assignedOutlet(ctx);
  lines.push(`Сегодня ${today.split("-").reverse().join(".")} (МСК). Период фактов: ${from.split("-").reverse().join(".")} — ${today.split("-").reverse().join(".")}. Числа посчитаны системой, не моделью.${point ? " Данные только по точке управляющего." : ""}`);

  let byDay: { date: string; kop: number }[] = [];
  const productHist = new Map<string, ProductHistory>();
  let todayRevenueKop = 0;
  let weekRevenueKop = 0;

  if (can(ctx, "sales.view")) {
    const sales = await salesLite(ctx, from, today);
    const all = summarize(sales);
    const week = summarize(sales.filter((s) => s.soldAt >= mskStart(from7).toISOString()));
    const day = summarize(sales.filter((s) => s.soldAt >= mskStart(today).toISOString()));
    todayRevenueKop = day.netKop;
    weekRevenueKop = week.netKop;
    byDay = all.byDay;
    const hourParts = HOURS.map((h) => all.byHour[h] ? `${h}:00 ${formatRub(all.byHour[h])}` : null).filter(Boolean);
    lines.push(`Продажи за 7 дней: выручка ${formatRub(week.netKop)}, чеков ${week.checks}, средний чек ${week.avgCheckKop == null ? "—" : formatRub(week.avgCheckKop)}. Сегодня: ${day.checks ? `${formatRub(day.netKop)}, чеков ${day.checks}` : "продаж пока нет"}.`);
    if (hourParts.length) lines.push(`Выручка по часам (за весь период, 7–22): ${hourParts.join("; ")}.`);
    const top = all.byProduct.slice(0, 10);
    if (top.length) lines.push(`Топ товаров по выручке: ${top.map((p) => `${p.name} ${formatRub(p.amountKop)} (${qty(p.qtyMilli / 1000)} шт)`).join("; ")}.`);
    for (const p of all.byProduct) {
      productHist.set(p.key, { key: p.key, name: p.name, byDate: [], onHand: 0, writeoffQty14d: 0, soldQty14d: 0 });
    }
    for (const s of sales) {
      const date = mskParts(s.soldAt).date;
      const sign = s.isReturn ? -1 : 1;
      for (const l of s.lines) {
        const key = l.productId ?? `name:${l.name}`;
        const row = productHist.get(key) ?? { key, name: l.name, byDate: [], onHand: 0, writeoffQty14d: 0, soldQty14d: 0 };
        const q = sign * l.qtyMilli / 1000;
        const existing = row.byDate.find((d) => d.date === date);
        if (existing) existing.qty += q;
        else row.byDate.push({ date, qty: q });
        if (date >= from14) row.soldQty14d += Math.max(0, q);
        productHist.set(key, row);
      }
    }
  } else {
    lines.push("Продажи: нет доступа.");
  }

  if (can(ctx, "warehouse.view") || can(ctx, "purchasing.view")) {
    const [items, bal] = await Promise.all([
      db.stockItem.findMany({ where: { isArchived: false }, select: { id: true, name: true, unit: true, minQtyMilli: true } }),
      computeBalances(ctx.legalEntityIds, undefined, point?.id),
    ]);
    const byItem = new Map<string, number>();
    for (const b of bal) byItem.set(b.itemId, (byItem.get(b.itemId) ?? 0) + b.qtyMilli);
    const nameQty = new Map<string, number>();
    const low: string[] = [];
    for (const it of items) {
      const on = byItem.get(it.id) ?? 0;
      nameQty.set(it.name.toLowerCase(), on / 1000);
      if (it.minQtyMilli != null && on < it.minQtyMilli) low.push(`${it.name}: ${qty(on / 1000)} ${it.unit} при минимуме ${qty(it.minQtyMilli / 1000)}`);
    }
    for (const p of productHist.values()) {
      const on = nameQty.get(p.name.toLowerCase());
      if (on != null) p.onHand = on;
    }
    const positive = items.filter((it) => (byItem.get(it.id) ?? 0) > 0).slice(0, 12);
    if (positive.length) lines.push(`Остатки (агрегат, без привязки к сотрудникам): ${positive.map((it) => `${it.name} ${qty((byItem.get(it.id) ?? 0) / 1000)} ${it.unit}`).join("; ")}.`);
    lines.push(low.length ? `Ниже минимума: ${low.slice(0, 8).join("; ")}.` : "Критических остатков нет.");
  }

  if (can(ctx, "warehouse.view") || can(ctx, "warehouse.writeoff")) {
    const acts = await db.writeOffAct.findMany({
      where: { legalEntityId: { in: ctx.legalEntityIds }, ...(point ? { OR: [{ outletId: point.id }, { warehouse: { outletId: point.id } }] } : {}), status: "POSTED", date: { gte: mskStart(from14), lt: mskStart(addDays(today, 1)) } },
      select: { totalCostKop: true, reason: true, lines: { select: { qtyMilli: true, amountKop: true, item: { select: { name: true, unit: true } } } } },
    });
    const byName = new Map<string, { qty: number; amount: number }>();
    let cost = 0;
    for (const a of acts) {
      cost += Number(a.totalCostKop);
      for (const l of a.lines) {
        const cur = byName.get(l.item.name) ?? { qty: 0, amount: 0 };
        cur.qty += l.qtyMilli / 1000;
        cur.amount += Number(l.amountKop);
        byName.set(l.item.name, cur);
      }
    }
    for (const p of productHist.values()) {
      const w = byName.get(p.name);
      if (w) p.writeoffQty14d = w.qty;
    }
    const topW = [...byName.entries()].sort((a, b) => b[1].amount - a[1].amount).slice(0, 8);
    lines.push(acts.length
      ? `Списания за 14 дней: ${acts.length} актов на ${formatRub(cost)}${topW.length ? `. Крупные позиции: ${topW.map(([n, v]) => `${n} ${qty(v.qty)} шт (${formatRub(v.amount)})`).join("; ")}` : ""}.`
      : "Списаний за 14 дней нет.");
  }

  if (can(ctx, "earnings.manage") || can(ctx, "staff.view") || can(ctx, "sales.view")) {
    const stats = await db.cashierShiftStat.findMany({
      where: { legalEntityId: { in: ctx.legalEntityIds }, ...(point ? { outletId: point.id } : {}), date: { gte: mskStart(from7), lt: mskStart(addDays(today, 1)) } },
      select: { revenueKop: true, receipts: true, date: true },
    });
    const n = stats.length;
    const rev = stats.reduce((a, s) => a + Number(s.revenueKop), 0);
    const receipts = stats.reduce((a, s) => a + s.receipts, 0);
    lines.push(n
      ? `Смены за 7 дней (без имён сотрудников): ${n} смен, выручка ${formatRub(rev)}, чеков ${receipts}, в среднем ${formatRub(n ? Math.round(rev / n) : 0)} на смену.`
      : "Закрытых смен за 7 дней нет.");
  }

  if (can(ctx, "finance.view") && !point) {
    const p = profitAndLoss(await loadTxInputs(ctx, { from: from7, to: today }), from7, today);
    lines.push(`Финансы за 7 дней: выручка ${formatRub(p.revenue)}, операционная прибыль ${formatRub(p.operatingProfit)}, чистая прибыль ${formatRub(p.netProfit)}.`);
  }

  const revenueForecast = forecastHorizon(byDay.map((d) => ({ date: d.date, value: d.kop })), today, 7, 8).map((r) => ({
    date: r.date, weekdayLabel: r.weekdayLabel, forecastKop: r.forecast, samples: r.samples,
  }));
  const tomorrow = addDays(today, 1);
  const bake = bakeRecommendations([...productHist.values()], tomorrow, 8, 15).map((b) => ({
    name: b.name, forecastQty: b.forecastQty, onHand: b.onHand, recommendQty: b.recommendQty, reason: b.reason,
  }));

  if (revenueForecast.length) {
    lines.push("Прогноз выручки (среднее за тот же день недели, до 8 недель): " + revenueForecast.map((d) => {
      const label = `${d.date.slice(8)}.${d.date.slice(5, 7)} ${d.weekdayLabel}`;
      return d.samples ? `${label} ${formatRub(d.forecastKop)} (${d.samples} набл.)` : `${label} недостаточно данных`;
    }).join("; ") + ".");
  }
  if (bake.length) {
    lines.push(`Рекомендации выпечки на завтра ${tomorrow.slice(8)}.${tomorrow.slice(5, 7)}: ` + bake.slice(0, 12).map((b) => `${b.name} — ${b.reason}`).join(" ") );
  }

  const factsText = lines.join("\n");
  const templateText = buildTemplate(today, todayRevenueKop, weekRevenueKop, revenueForecast, bake);
  return { today, periodFrom: from, periodTo: today, factsText, templateText, revenueForecast, bake, todayRevenueKop, weekRevenueKop };
}

function buildTemplate(today: string, todayKop: number, weekKop: number, forecast: DayForecast[], bake: BakeRec[]) {
  const d = today.split("-").reverse().join(".");
  const parts: string[] = [`Сводка дня ${d} (расчёт системы).`];
  parts.push(`Сегодня выручка ${formatRub(todayKop)}, за 7 дней ${formatRub(weekKop)}.`);
  if (forecast.length) {
    parts.push("Прогноз выручки на ближайшие дни: " + forecast.map((f) => {
      const label = `${f.date.slice(8)}.${f.date.slice(5, 7)} (${f.weekdayLabel})`;
      return f.samples ? `${label} ${formatRub(f.forecastKop)}` : `${label} мало данных`;
    }).join("; ") + ".");
  }
  if (bake.length) {
    parts.push("Выпечка на завтра: " + bake.filter((b) => b.recommendQty > 0).slice(0, 8).map((b) => `${b.name} ${qty(b.recommendQty)} шт (${b.reason})`).join(" "));
    if (!bake.some((b) => b.recommendQty > 0)) parts.push("Дополнительная выпечка на завтра по расчёту не требуется.");
  } else {
    parts.push("Недостаточно продаж, чтобы рекомендовать выпечку.");
  }
  return parts.filter(Boolean).join(" ");
}

export function entityKey(ctx: AuthCtx) {
  return [...ctx.legalEntityIds].sort().join(",") || "none";
}

