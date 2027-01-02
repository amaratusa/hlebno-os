/**
 * Инструменты аналитика: доставка, ЭДО, списания, дисциплина смен, коуч команды,
 * проактивные сигналы и сценарии «что если». Все числа считает система; у каждого вывода — ссылка на раздел.
 * Персональных данных нет: только агрегаты по ролям.
 */
import { db } from "../../db";
import { can, type AuthCtx } from "../../auth/context";
import { assignedOutlet } from "../../auth/outlet-scope";
import { badRequest, forbidden } from "../../errors";
import { salesLite, criticalStock } from "./insights";
import { budgetReport } from "./plan";
import { coachTeamAggregate } from "../role-coach";
import { summarize, mskParts } from "@/lib/calc/sales";
import { weekdaySeasonalAverage } from "@/lib/calc/forecast";
import { summarizeAttendance } from "@/lib/calc/attendance";
import { addDays, parseDateOnly, todayMsk, toDateOnly } from "@/lib/dates";
import { formatRub } from "@/lib/money";
import { WRITE_OFF_REASON_LABELS, ROLE_LABELS } from "@/lib/labels";
import type { Insight } from "./ai";

const mskStart = (d: string) => new Date(`${d}T00:00:00+03:00`);
const fmtDate = (s: string) => s.split("-").reverse().join(".");
const pctStr = (v: number) => `${(Math.round(v * 10) / 10).toString().replace(".", ",")}%`;
/** Права, которых может не быть в этой ветке (ЭДО), проверяем по строке. */
const has = (ctx: AuthCtx, p: string) => (ctx.permissions as Set<string>).has(p);

const DELIVERY_LATE_MIN = 15;
const ACTIVE_DELIVERY = ["PLANNED", "ASSIGNED", "IN_TRANSIT"] as const;

// ───────── Доставка ─────────
export async function deliveryFacts(ctx: AuthCtx, days = 14) {
  if (!can(ctx, "delivery.view")) throw forbidden("Нет доступа к доставке");
  const point = await assignedOutlet(ctx);
  const to = todayMsk(), from = addDays(to, -(days - 1));
  const rows = await db.delivery.findMany({
    where: { order: { deliverySimulation: false, legalEntityId: { in: ctx.legalEntityIds }, ...(point ? { outletId: point.id } : {}) }, OR: [{ scheduledAt: { gte: mskStart(from) } }, { createdAt: { gte: mskStart(from) } }] },
    select: { status: true, scheduledAt: true, deliveredAt: true },
  });
  const now = Date.now();
  const delivered = rows.filter((r) => r.status === "DELIVERED");
  const lateDelivered = delivered.filter((r) => r.scheduledAt && r.deliveredAt && r.deliveredAt.getTime() - r.scheduledAt.getTime() > DELIVERY_LATE_MIN * 60_000);
  const overdueActive = rows.filter((r) => (ACTIVE_DELIVERY as readonly string[]).includes(r.status) && r.scheduledAt && now - r.scheduledAt.getTime() > DELIVERY_LATE_MIN * 60_000);
  const failed = rows.filter((r) => r.status === "FAILED" || r.status === "CANCELLED");
  const onTimeDen = delivered.filter((r) => r.scheduledAt && r.deliveredAt).length;
  return { from, to, total: rows.length, delivered: delivered.length, late: lateDelivered.length, onTimeDen, overdueActive: overdueActive.length, failed: failed.length, active: rows.filter((r) => (ACTIVE_DELIVERY as readonly string[]).includes(r.status)).length };
}

async function deliveryInsight(ctx: AuthCtx): Promise<Insight> {
  const d = await deliveryFacts(ctx);
  return {
    intent: "delivery", title: "Доставка за 14 дней", period: `${fmtDate(d.from)} — ${fmtDate(d.to)}`, href: "/delivery",
    source: "Доставка: заказы с доставкой, плановое и фактическое время", method: `Опоздание — вручено позже планового времени более чем на ${DELIVERY_LATE_MIN} мин`,
    facts: [
      { label: "Доставок всего", value: String(d.total) },
      { label: "Доставлено", value: String(d.delivered) },
      { label: "Вовремя", value: d.onTimeDen ? pctStr(((d.onTimeDen - d.late) / d.onTimeDen) * 100) : "—" },
      { label: "С опозданием", value: String(d.late) },
      { label: "Сейчас в работе", value: String(d.active) },
      { label: "Просрочены сейчас", value: String(d.overdueActive) },
      { label: "Не доставлено / отменено", value: String(d.failed) },
    ],
    empty: d.total === 0,
  };
}

// ───────── ЭДО (если модуль есть в сборке) ─────────
async function edoAvailable() {
  const r = await db.$queryRawUnsafe<{ t: string | null }[]>(`select to_regclass('public."EdoDocument"')::text as t`);
  return !!r[0]?.t;
}

export async function edoFacts(ctx: AuthCtx) {
  if (!has(ctx, "edo.view")) throw forbidden("Нет доступа к ЭДО");
  if (!(await edoAvailable())) return null;
  const point = await assignedOutlet(ctx);
  const rows = await db.$queryRawUnsafe<{ status: string; n: number; oldest: Date | null; total: string | null }[]>(
    `select status::text as status, count(*)::int as n, min(coalesce("receivedFromOperatorAt","createdAt")) as oldest, sum("totalKop")::text as total
     from "EdoDocument" where "legalEntityId" = any($1::text[]) and ($2::text is null or "outletId" = $2) group by status`,
    ctx.legalEntityIds, point?.id ?? null,
  );
  const by = new Map(rows.map((r) => [r.status, r]));
  const pending = ["NEW", "NEEDS_CLARIFICATION"].map((s) => by.get(s)).filter(Boolean) as typeof rows;
  const oldest = pending.map((r) => r.oldest).filter(Boolean).sort((a, b) => a!.getTime() - b!.getTime())[0] ?? null;
  const pendingDays = oldest ? Math.floor((Date.now() - oldest.getTime()) / 86_400_000) : 0;
  return {
    total: rows.reduce((a, r) => a + r.n, 0),
    pending: pending.reduce((a, r) => a + r.n, 0),
    pendingKop: pending.reduce((a, r) => a + Number(r.total ?? 0), 0),
    accepted: by.get("ACCEPTED")?.n ?? 0,
    rejected: by.get("REJECTED")?.n ?? 0,
    clarify: by.get("NEEDS_CLARIFICATION")?.n ?? 0,
    oldestPendingDays: pendingDays,
  };
}

async function edoInsight(ctx: AuthCtx): Promise<Insight> {
  const e = await edoFacts(ctx);
  if (!e) return { intent: "edo", title: "Входящие документы ЭДО", period: null, source: "ЭДО", method: "—", facts: [], empty: true };
  return {
    intent: "edo", title: "Входящие документы ЭДО", period: "на сейчас", href: "/edo",
    source: "ЭДО: входящие УПД и счета-фактуры от оператора", method: "Ожидают решения — статусы «Новый» и «Нужно уточнение»; возраст — от получения у оператора",
    facts: [
      { label: "Документов всего", value: String(e.total) },
      { label: "Ожидают решения", value: String(e.pending) },
      { label: "Сумма ожидающих", value: formatRub(e.pendingKop) },
      { label: "Самый старый ждёт, дней", value: e.pending ? String(e.oldestPendingDays) : "—" },
      { label: "Принято", value: String(e.accepted) },
      { label: "Отклонено", value: String(e.rejected) },
    ],
    empty: e.total === 0,
  };
}

// ───────── Списания ─────────
export async function writeoffFacts(ctx: AuthCtx) {
  if (!can(ctx, "warehouse.view") && !can(ctx, "warehouse.writeoff")) throw forbidden("Нет доступа к складу");
  const point = await assignedOutlet(ctx);
  const today = todayMsk();
  const from = addDays(today, -34);
  const acts = await db.writeOffAct.findMany({
    where: { legalEntityId: { in: ctx.legalEntityIds }, ...(point ? { OR: [{ outletId: point.id }, { warehouse: { outletId: point.id } }] } : {}), status: "POSTED", date: { gte: parseDateOnly(from), lte: parseDateOnly(today) } },
    select: { date: true, reason: true, totalCostKop: true },
  });
  const last7From = addDays(today, -6);
  let last7 = 0, prev28 = 0;
  const byReason = new Map<string, number>();
  for (const a of acts) {
    const d = toDateOnly(a.date)!;
    const v = Number(a.totalCostKop);
    if (d >= last7From) { last7 += v; byReason.set(a.reason, (byReason.get(a.reason) ?? 0) + v); } else prev28 += v;
  }
  const weeklyAvg = Math.round(prev28 / 4);
  return { from: last7From, to: today, last7, weeklyAvg, ratio: weeklyAvg > 0 ? last7 / weeklyAvg : null, byReason: [...byReason.entries()].sort((a, b) => b[1] - a[1]), acts: acts.length };
}

async function writeoffInsight(ctx: AuthCtx): Promise<Insight> {
  const w = await writeoffFacts(ctx);
  return {
    intent: "writeoffs", title: "Списания: неделя против обычного", period: `${fmtDate(w.from)} — ${fmtDate(w.to)}`, href: "/warehouse/write-offs",
    source: "Склад: проведённые акты списания", method: "Себестоимость списаний за 7 дней против средней недели за предыдущие 4 недели",
    facts: [
      { label: "За 7 дней", value: formatRub(w.last7) },
      { label: "Обычная неделя", value: formatRub(w.weeklyAvg) },
      { label: "Отношение", value: w.ratio == null ? "—" : `×${w.ratio.toFixed(1).replace(".", ",")}` },
      ...w.byReason.slice(0, 4).map(([r, v]) => ({ label: WRITE_OFF_REASON_LABELS[r as keyof typeof WRITE_OFF_REASON_LABELS] ?? r, value: formatRub(v) })),
    ],
    empty: w.acts === 0,
  };
}

// ───────── Дисциплина смен (без имён) ─────────
export async function staffFacts(ctx: AuthCtx, days = 14) {
  if (!can(ctx, "staff.view")) throw forbidden("Нет доступа к персоналу");
  const point = await assignedOutlet(ctx);
  const today = todayMsk(), from = addDays(today, -(days - 1));
  const shifts = await db.shift.findMany({
    where: { employee: { legalEntityId: { in: ctx.legalEntityIds } }, ...(point ? { OR: [{ outletId: point.id }, { outletId: null, employee: { outletId: point.id } }] } : {}), date: { gte: parseDateOnly(from), lte: parseDateOnly(today) } },
    select: { date: true, startTime: true, status: true, checkInAt: true, employee: { select: { user: { select: { role: true } } } } },
  });
  const byRole = new Map<string, typeof shifts>();
  for (const s of shifts) {
    const r = s.employee.user?.role ?? "OTHER";
    byRole.set(r, [...(byRole.get(r) ?? []), s]);
  }
  const conv = (list: typeof shifts) => summarizeAttendance(list.map((s) => ({ date: toDateOnly(s.date)!, startTime: s.startTime, status: s.status, checkInAt: s.checkInAt })), today);
  return { from, to: today, all: conv(shifts), roles: [...byRole.entries()].map(([role, list]) => ({ role, label: ROLE_LABELS[role as keyof typeof ROLE_LABELS] ?? "Без учётной записи", ...conv(list) })) };
}

async function staffInsight(ctx: AuthCtx): Promise<Insight> {
  const s = await staffFacts(ctx);
  const late = s.all.counted ? (s.all.late / s.all.counted) * 100 : 0;
  return {
    intent: "staff", title: "Приход на смену за 14 дней", period: `${fmtDate(s.from)} — ${fmtDate(s.to)}`, href: "/staff/schedule",
    source: "Персонал: график и фактическая отметка прихода", method: "Опоздание — приход позже начала смены более чем на 5 мин; пропуск считается не вовремя. Без имён — только по должностям",
    facts: [
      { label: "Смен с отметкой или пропуском", value: String(s.all.counted) },
      { label: "Вовремя", value: s.all.counted ? pctStr((s.all.onTime / s.all.counted) * 100) : "—" },
      { label: "Опозданий", value: s.all.counted ? `${s.all.late} (${pctStr(late)})` : "—" },
      { label: "Средняя задержка", value: s.all.avgLateMin ? `${s.all.avgLateMin} мин` : "—" },
      { label: "Без отметки", value: String(s.all.unmarked) },
      ...s.roles.filter((r) => r.counted > 0).map((r) => ({ label: `${r.label}: вовремя`, value: `${r.onTime} из ${r.counted}` })),
    ],
    empty: s.all.counted === 0 && s.all.unmarked === 0,
  };
}

async function coachInsight(ctx: AuthCtx): Promise<Insight> {
  const agg = await coachTeamAggregate(ctx);
  if (!agg) throw forbidden("Нет доступа к мотивации команды");
  return {
    intent: "coach", title: "Команда против норм (без имён)", period: "последние 28 дней", href: "/motivation",
    source: "Коуч по должностям: смены продавцов, задания пекаря, показатели точки", method: "Нормы — стартовые, подстроенные по данным или заданные руководителем; имена — только в «Мотивации»",
    facts: agg.flatMap((r) => [
      { label: `${r.role}: сотрудников`, value: String(r.people) },
      { label: `${r.role}: ниже нормы хотя бы по одному показателю`, value: String(r.belowAny) },
      ...(r.focus.length ? [{ label: `${r.role}: фокус`, value: r.focus.join("; ") }] : []),
    ]),
    empty: agg.every((r) => r.people === 0),
  };
}

// ───────── Сигналы ─────────
export type SignalLevel = "critical" | "warning" | "info";
export interface Signal { id: string; level: SignalLevel; title: string; detail: string; href: string; action: string; period: string; method: string }

async function safe<T>(f: () => Promise<T>): Promise<T | null> {
  try { return await f(); } catch { return null; }
}

/** Проактивные сигналы: правила по уже посчитанным числам; без модели. */
export async function analystSignals(ctx: AuthCtx): Promise<{ signals: Signal[]; checked: string[]; at: string }> {
  const out: Signal[] = [];
  const checked: string[] = [];
  const today = todayMsk();
  const point = await assignedOutlet(ctx);

  if (can(ctx, "sales.view")) {
    checked.push("выручка против прогноза");
    const sales = await salesLite(ctx, addDays(today, -62), addDays(today, -1));
    const series = summarize(sales).byDay.map((d) => ({ date: d.date, value: d.kop }));
    const byDate = new Map(series.map((s) => [s.date, s.value]));
    let fact = 0, fc = 0, days = 0;
    for (let i = 1; i <= 7; i++) {
      const d = addDays(today, -i);
      const f = weekdaySeasonalAverage(series, d, 8);
      if (f.samples < 2) continue;
      fact += byDate.get(d) ?? 0; fc += f.forecast; days++;
    }
    if (days >= 5 && fc > 0) {
      const dev = (fact - fc) / fc * 100;
      const period = `${fmtDate(addDays(today, -7))} — ${fmtDate(addDays(today, -1))}`;
      if (dev <= -10) out.push({ id: "revenue-below", level: dev <= -20 ? "critical" : "warning", title: `Выручка ниже прогноза на ${pctStr(-dev)}`, detail: `Факт ${formatRub(fact)} против прогноза ${formatRub(fc)} за ${days} дн.`, href: "/sales", action: "Проверьте часы и товары с просадкой, план выпечки и наличие на витрине", period, method: "Прогноз — среднее за тот же день недели за 8 недель" });
      else if (dev >= 10) out.push({ id: "revenue-above", level: "info", title: `Выручка выше прогноза на ${pctStr(dev)}`, detail: `Факт ${formatRub(fact)} против прогноза ${formatRub(fc)} за ${days} дн.`, href: "/production", action: "Проверьте, хватает ли выпечки и сырья под возросший спрос", period, method: "Прогноз — среднее за тот же день недели за 8 недель" });
    }
  }

  if (can(ctx, "warehouse.view") || can(ctx, "warehouse.writeoff")) {
    checked.push("списания");
    const w = await safe(() => writeoffFacts(ctx));
    if (w && w.ratio != null && w.ratio >= 1.5 && w.last7 >= 50_000) {
      const top = w.byReason[0];
      out.push({ id: "writeoff-spike", level: w.ratio >= 2.5 ? "critical" : "warning", title: `Списания выросли в ${w.ratio.toFixed(1).replace(".", ",")} раза`, detail: `${formatRub(w.last7)} за 7 дней при обычной неделе ${formatRub(w.weeklyAvg)}${top ? `; больше всего — «${WRITE_OFF_REASON_LABELS[top[0] as keyof typeof WRITE_OFF_REASON_LABELS] ?? top[0]}»` : ""}`, href: "/warehouse/write-offs", action: "Сверьте план выпечки с продажами и сроки годности", period: `${fmtDate(w.from)} — ${fmtDate(w.to)}`, method: "7 дней против средней недели за 4 предыдущие" });
    }
  }

  if (can(ctx, "warehouse.view") || can(ctx, "purchasing.view")) {
    checked.push("остатки и сроки");
    const crit = await safe(() => criticalStock(ctx));
    if (crit?.length) out.push({ id: "stock-critical", level: "warning", title: `Ниже минимума: ${crit.length} поз.`, detail: crit.slice(0, 4).map((c) => c.name).join(", "), href: can(ctx, "purchasing.view") ? "/purchasing/recommendations" : "/warehouse", action: "Сформируйте закупку по рекомендации", period: "на сейчас", method: "Остаток по складам против минимального остатка в карточке" });
    const exp = await db.stockMovement.count({ where: { legalEntityId: { in: ctx.legalEntityIds }, warehouse: point ? { outletId: point.id } : undefined, type: { in: ["RECEIPT", "PRODUCTION_IN"] }, expiryDate: { gte: parseDateOnly(today), lte: parseDateOnly(addDays(today, 2)) } } });
    if (exp > 0) out.push({ id: "expiry", level: "warning", title: `Истекает срок: ${exp} партий за 2 дня`, detail: "Партии прихода и выпуска со сроком годности до послезавтра", href: "/warehouse", action: "Используйте эти партии первыми или выставьте на витрину", period: `${fmtDate(today)} — ${fmtDate(addDays(today, 2))}`, method: "Дата годности в приходе/выпуске" });
  }

  if (can(ctx, "delivery.view")) {
    checked.push("доставка");
    const d = await safe(() => deliveryFacts(ctx, 7));
    if (d) {
      if (d.overdueActive > 0) out.push({ id: "delivery-overdue", level: "critical", title: `Просрочено доставок сейчас: ${d.overdueActive}`, detail: `Плановое время прошло более ${DELIVERY_LATE_MIN} мин назад, заказ ещё не вручён`, href: "/delivery", action: "Свяжитесь с курьером и предупредите клиента", period: "на сейчас", method: "Активные доставки с плановым временем в прошлом" });
      if (d.onTimeDen >= 5 && d.late / d.onTimeDen >= 0.2) out.push({ id: "delivery-late", level: "warning", title: `Опаздывает ${pctStr(d.late / d.onTimeDen * 100)} доставок`, detail: `${d.late} из ${d.onTimeDen} за 7 дней`, href: "/delivery", action: "Пересмотрите слоты и зоны доставки", period: `${fmtDate(d.from)} — ${fmtDate(d.to)}`, method: `Вручено позже плана более чем на ${DELIVERY_LATE_MIN} мин` });
    }
  }

  if (has(ctx, "edo.view")) {
    checked.push("ЭДО");
    const e = await safe(() => edoFacts(ctx));
    if (e && e.pending > 0 && e.oldestPendingDays >= 2) out.push({ id: "edo-pending", level: "warning", title: `ЭДО: ${e.pending} док. ждут решения`, detail: `Самый старый — ${e.oldestPendingDays} дн., сумма ${formatRub(e.pendingKop)}`, href: "/edo", action: "Примите или отклоните документы, чтобы не сорвать сроки поставщику", period: "на сейчас", method: "Статусы «Новый» и «Нужно уточнение»" });
  }

  if (can(ctx, "finance.view") && !point) {
    checked.push("бюджет");
    const b = await safe(() => budgetReport(ctx, today.slice(0, 7)));
    const over = (b?.rows ?? []).filter((r) => r.kind === "EXPENSE" && r.plannedKop > 0 && r.actualKop > r.plannedKop);
    if (over.length) out.push({ id: "budget-over", level: "warning", title: `Бюджет превышен по ${over.length} стат.`, detail: over.slice(0, 3).map((r) => `${r.categoryName}: +${formatRub(r.actualKop - r.plannedKop)}`).join("; "), href: "/finance/budget", action: "Проверьте расходы по статьям", period: today.slice(0, 7), method: "Факт месяца против бюджета" });
  }

  if (can(ctx, "staff.view")) {
    checked.push("приход на смену");
    const s = await safe(() => staffFacts(ctx, 7));
    if (s && s.all.counted >= 5 && s.all.late / s.all.counted >= 0.15) out.push({ id: "staff-late", level: "warning", title: `Опоздания: ${pctStr(s.all.late / s.all.counted * 100)} смен`, detail: `${s.all.late} из ${s.all.counted} за 7 дней, в среднем ${s.all.avgLateMin} мин`, href: can(ctx, "earnings.manage") ? "/motivation" : "/staff/schedule", action: "Обсудите с командой начало смен; подробности по людям — в «Мотивации»", period: `${fmtDate(s.from)} — ${fmtDate(s.to)}`, method: "Приход позже начала более чем на 5 мин" });
  }

  if (can(ctx, "earnings.manage")) {
    checked.push("нормы по должностям");
    const agg = await safe(() => coachTeamAggregate(ctx));
    const below = (agg ?? []).reduce((a, r) => a + r.belowAny, 0);
    if (below > 0) out.push({ id: "coach-below", level: "info", title: `Ниже нормы: ${below} сотр.`, detail: (agg ?? []).filter((r) => r.belowAny).map((r) => `${r.role}: ${r.belowAny}`).join("; "), href: "/motivation", action: "Откройте карточки и поставьте задачи смены", period: "28 дней", method: "Показатели должности против действующих норм" });
  }

  const order: Record<SignalLevel, number> = { critical: 0, warning: 1, info: 2 };
  out.sort((a, b) => order[a.level] - order[b.level]);
  return { signals: out, checked, at: new Date().toISOString() };
}

async function signalsInsight(ctx: AuthCtx): Promise<Insight> {
  const s = await analystSignals(ctx);
  return {
    intent: "signals", title: "Что требует внимания", period: "на сейчас", href: "/intelligence?tab=signals",
    source: `Проверено: ${s.checked.join(", ") || "—"}`, method: "Правила по посчитанным системой числам",
    facts: s.signals.map((x) => ({ label: x.title, value: x.detail, href: x.href })),
    empty: s.signals.length === 0,
  };
}

// ───────── Сценарии «что если» ─────────
export type WhatIfInput =
  | { kind: "bake"; product: string; deltaQty: number }
  | { kind: "price"; product: string; pricePct: number; volumePct?: number }
  | { kind: "avg_check"; deltaRub: number };

async function productStats(ctx: AuthCtx, days = 28) {
  const to = addDays(todayMsk(), -1), from = addDays(to, -(days - 1));
  const sales = await salesLite(ctx, from, to);
  const map = new Map<string, { name: string; qty: number; amount: number; cost: number; costQty: number; days: Set<string> }>();
  for (const s of sales) {
    if (s.isReturn) continue;
    const date = mskParts(s.soldAt).date;
    for (const l of s.lines) {
      const r = map.get(l.name) ?? { name: l.name, qty: 0, amount: 0, cost: 0, costQty: 0, days: new Set<string>() };
      r.qty += l.qtyMilli / 1000; r.amount += l.amountKop; r.days.add(date);
      if (l.costKop != null) { r.cost += l.costKop; r.costQty += l.qtyMilli / 1000; }
      map.set(l.name, r);
    }
  }
  return { from, to, days, sales, items: [...map.values()].sort((a, b) => b.amount - a.amount) };
}

export async function whatIfOptions(ctx: AuthCtx) {
  if (!can(ctx, "sales.view")) throw forbidden("Нет доступа к продажам");
  const s = await productStats(ctx);
  return { products: s.items.slice(0, 40).map((p) => p.name) };
}

export async function whatIf(ctx: AuthCtx, input: WhatIfInput) {
  if (!can(ctx, "sales.view")) throw forbidden("Нет доступа к продажам");
  const st = await productStats(ctx);
  const period = `${fmtDate(st.from)} — ${fmtDate(st.to)}`;
  const base = { period, href: "/sales", forecast: true as const, source: "Продажи за 28 дней; себестоимость — из строк чеков по техкартам" };
  if (input.kind === "avg_check") {
    const s = summarize(st.sales);
    const checksPerWeek = s.checks / st.days * 7;
    const delta = Math.round(input.deltaRub * 100 * checksPerWeek);
    return { ...base, title: `Средний чек ${input.deltaRub >= 0 ? "+" : ""}${input.deltaRub} ₽`, method: "Чеков в неделю (по 28 дням) × прирост среднего чека; число чеков считаем неизменным",
      facts: [
        { label: "Средний чек сейчас", value: s.avgCheckKop == null ? "—" : formatRub(s.avgCheckKop) },
        { label: "Чеков в неделю", value: String(Math.round(checksPerWeek)) },
        { label: "Выручка: изменение в неделю", value: formatRub(delta) },
        { label: "Выручка: изменение в месяц (30 дн.)", value: formatRub(Math.round(delta / 7 * 30)) },
      ] };
  }
  const p = st.items.find((x) => x.name === input.product);
  if (!p) throw badRequest("Нет продаж этого товара за 28 дней");
  const price = p.qty > 0 ? p.amount / p.qty : 0;
  const unitCost = p.costQty > 0 ? p.cost / p.costQty : null;
  const perDay = p.qty / st.days;
  if (input.kind === "bake") {
    const n = Math.round(input.deltaQty);
    if (!n) throw badRequest("Укажите, на сколько штук изменить выпечку");
    const breakEven = unitCost != null && price > 0 ? unitCost / price * 100 : null;
    const facts = [
      { label: "Продаётся в день (среднее)", value: `${(Math.round(perDay * 10) / 10).toString().replace(".", ",")} шт` },
      { label: "Цена (средняя)", value: formatRub(Math.round(price)) },
      { label: "Себестоимость штуки", value: unitCost == null ? "нет данных" : formatRub(Math.round(unitCost)) },
    ];
    if (n > 0) facts.push(
      { label: `Если продадим все +${n} шт`, value: `+${formatRub(Math.round(n * price))} выручки${unitCost != null ? `, +${formatRub(Math.round(n * (price - unitCost)))} маржи` : ""}` },
      { label: "Если не продадим ни одной", value: unitCost == null ? "списание по себестоимости — нет данных" : `списание ${formatRub(Math.round(n * unitCost))}` },
      { label: "Окупится, если продать не меньше", value: breakEven == null ? "—" : `${pctStr(breakEven)} доп. выпечки (${Math.ceil(n * breakEven / 100)} шт)` },
    );
    else facts.push(
      { label: `Если спрос не изменится, теряем до`, value: `${formatRub(Math.round(-n * price))} выручки в день` },
      { label: "Экономим на списании, если это был излишек", value: unitCost == null ? "нет данных" : formatRub(Math.round(-n * unitCost)) },
    );
    return { ...base, href: "/production", title: `Выпечка «${p.name}» ${n > 0 ? "+" : ""}${n} шт в день`, method: "Верхняя и нижняя граница: всё продано / ничего не продано; точка безубыточности = себестоимость / цена", facts };
  }
  const pp = input.pricePct / 100, vp = (input.volumePct ?? 0) / 100;
  const qWeek = perDay * 7;
  const revNow = qWeek * price, revNew = qWeek * (1 + vp) * price * (1 + pp);
  const facts = [
    { label: "Продаётся в неделю", value: `${Math.round(qWeek)} шт` },
    { label: "Цена сейчас → новая", value: `${formatRub(Math.round(price))} → ${formatRub(Math.round(price * (1 + pp)))}` },
    { label: "Выручка в неделю: изменение", value: formatRub(Math.round(revNew - revNow)) },
  ];
  if (unitCost != null) {
    const mNow = qWeek * (price - unitCost), mNew = qWeek * (1 + vp) * (price * (1 + pp) - unitCost);
    facts.push({ label: "Маржа в неделю: изменение", value: formatRub(Math.round(mNew - mNow)) });
    if (pp > 0) facts.push({ label: "Маржа не упадёт, если продажи снизятся не больше чем на", value: pctStr((1 - (price - unitCost) / (price * (1 + pp) - unitCost)) * 100) });
  }
  return { ...base, href: "/assortment", title: `Цена «${p.name}» ${input.pricePct >= 0 ? "+" : ""}${input.pricePct}%${vp ? `, продажи ${input.volumePct! >= 0 ? "+" : ""}${input.volumePct}%` : ""}`, method: "Недельные продажи × новая цена; изменение объёма — ваше допущение", facts };
}

// ───────── Намерения для чата ─────────
export const TOOL_INTENTS: { key: string; match: RegExp; run: (ctx: AuthCtx) => Promise<Insight> }[] = [
  { key: "signals", match: /внимани|сигнал|проблем|что не так|риск|тревог/i, run: signalsInsight },
  { key: "delivery", match: /доставк|курьер|опаздыва.*достав/i, run: deliveryInsight },
  { key: "edo", match: /эдо|упд|счет.?фактур|счёт.?фактур|входящ.*документ|диадок|сбис/i, run: edoInsight },
  { key: "writeoffs", match: /списан|брак|порч|выброс/i, run: writeoffInsight },
  { key: "staff", match: /опозда|приход на смен|дисциплин|смен[аы]? вовремя/i, run: staffInsight },
  { key: "coach", match: /команд|норм[аыу]|коуч|сотрудник|продавц|пекар/i, run: coachInsight },
];
