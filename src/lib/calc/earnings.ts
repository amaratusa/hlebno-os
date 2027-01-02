/**
 * «Мой заработок» и персональный коуч: детерминированные расчёты (норма, бонусы, лимиты, прогноз, цели смены).
 * Все суммы — целые копейки. ИИ здесь не участвует: модель (если подключена) только формулирует текст по этим числам.
 */
import { spotGoalProgress } from "./weakspots";

export type WindowKey = "morning" | "day" | "evening";
export const WINDOWS: Record<WindowKey, { from: number; to: number; label: string; short: string }> = {
  morning: { from: 7, to: 11, label: "утром (до 11:00)", short: "до 11" },
  day: { from: 11, to: 16, label: "днём (11–16)", short: "11–16" },
  evening: { from: 16, to: 24, label: "вечером (после 16:00)", short: "после 16" },
};
export const WINDOW_KEYS: WindowKey[] = ["morning", "day", "evening"];

export function windowOf(hour: number): WindowKey {
  if (hour < WINDOWS.morning.to) return "morning";
  if (hour < WINDOWS.day.to) return "day";
  return "evening";
}

/** Смен в истории, после которых коуч опирается на личные данные, а не на общие правила. */
export const COLD_START_SHIFTS = 15;

/** Итоги одной смены одного кассира (только его чеки). */
export interface ShiftData {
  /** Продажи по часам МСК: выручка и число чеков. */
  hours: Record<string, { r: number; n: number }>;
  /** Выручка по категориям. */
  categories: Record<string, number>;
  /** Товары: штуки (или кг) всего и по окнам смены, категория. */
  products: Record<string, { q: number; r: number; w: Partial<Record<WindowKey, number>>; c?: string | null }>;
  /** Качество чеков по окнам смены (позиции, допродажи, возвраты, скидки). У старых смен нет — досчитывается по чекам. */
  q?: Partial<Record<WindowKey, WindowQuality>>;
}

/** Качество чеков кассира в одном окне дня, суммы по смене. Из этого считаются слабые места. */
export interface WindowQuality {
  /** Чеки продажи. */
  n: number;
  /** Штук в чеках (весовой товар — одна позиция). */
  items: number;
  /** Выручка чеков продажи. */
  rev: number;
  /** Сумма строк до скидки и скидки. */
  gross: number;
  disc: number;
  /** Чеки возврата и аннулированные чеки. */
  ret: number;
  canc: number;
  /** Часы окна, в которые были продажи. */
  hrs: number;
  /** Чеки с напитком, из них с выпечкой в том же чеке. */
  drinkN: number;
  attN: number;
  /** Выручка целевых категорий (выпечка и кондитерские). */
  tcRev: number;
}

export interface ShiftStat {
  userId: string;
  outletId: string;
  /** YYYY-MM-DD */
  date: string;
  revenueKop: number;
  receipts: number;
  data: ShiftData;
}

export const emptyShiftData = (): ShiftData => ({ hours: {}, categories: {}, products: {} });

/** Чек для агрегации (продажа — плюс, возврат — минус). */
export interface ReceiptForStat {
  soldAt: Date;
  totalKop: number;
  refund: boolean;
  /** Аннулированный до пробития чек: в выручку не идёт, считается только в доле отмен. */
  cancelled?: boolean;
  lines: { name: string; qtyMilli: number; amountKop: number; category: string | null; weighted?: boolean; discountKop?: number }[];
}

const DRINK_RE = /напит|кофе|чай/i;
const PASTRY_RE = /выпеч|кондитер|десерт|круассан|булоч|пирож/i;
export const isDrinkCategory = (c: string | null | undefined) => !!c && DRINK_RE.test(c);
export const isPastryCategory = (c: string | null | undefined) => !!c && PASTRY_RE.test(c);
const emptyQuality = (): WindowQuality => ({ n: 0, items: 0, rev: 0, gross: 0, disc: 0, ret: 0, canc: 0, hrs: 0, drinkN: 0, attN: 0, tcRev: 0 });

export function mskHour(d: Date): number {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Moscow", hour: "2-digit", hour12: false }).format(d)) % 24;
}

/** Агрегирует чеки кассира за смену. Возвраты уменьшают выручку и количество, но не число чеков. */
export function aggregateReceipts(receipts: ReceiptForStat[]): { revenueKop: number; receipts: number; data: ShiftData } {
  const data = emptyShiftData();
  const q: Partial<Record<WindowKey, WindowQuality>> = {};
  const hoursSeen: Record<WindowKey, Set<number>> = { morning: new Set(), day: new Set(), evening: new Set() };
  let revenue = 0, count = 0;
  for (const r of receipts) {
    const sign = r.refund ? -1 : 1;
    const hour = mskHour(r.soldAt);
    const h = String(hour);
    const w = windowOf(hour);
    const wq = (q[w] ??= emptyQuality());
    if (r.cancelled) { wq.canc += 1; continue; }
    revenue += sign * r.totalKop;
    const slot = (data.hours[h] ??= { r: 0, n: 0 });
    slot.r += sign * r.totalKop;
    if (r.refund) wq.ret += 1;
    else {
      slot.n += 1; count += 1;
      wq.n += 1; wq.rev += r.totalKop; hoursSeen[w].add(hour);
      let drink = false, pastry = false;
      for (const l of r.lines) {
        wq.items += l.weighted ? 1 : l.qtyMilli / 1000;
        wq.gross += l.amountKop + (l.discountKop ?? 0);
        wq.disc += l.discountKop ?? 0;
        if (isDrinkCategory(l.category)) drink = true;
        if (isPastryCategory(l.category)) { pastry = true; wq.tcRev += l.amountKop; }
      }
      if (drink) { wq.drinkN += 1; if (pastry) wq.attN += 1; }
    }
    for (const l of r.lines) {
      const cat = l.category ?? "Без категории";
      data.categories[cat] = (data.categories[cat] ?? 0) + sign * l.amountKop;
      const p = (data.products[l.name] ??= { q: 0, r: 0, w: {}, c: l.category });
      const qty = (sign * l.qtyMilli) / 1000;
      p.q = round3(p.q + qty);
      p.r += sign * l.amountKop;
      p.w[w] = round3((p.w[w] ?? 0) + qty);
    }
  }
  for (const k of WINDOW_KEYS) if (q[k]) { q[k]!.hrs = hoursSeen[k].size; q[k]!.items = round3(q[k]!.items); }
  if (Object.keys(q).length) data.q = q;
  return { revenueKop: revenue, receipts: count, data };
}

const round3 = (x: number) => Math.round(x * 1000) / 1000;
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
export function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
/** Квантиль (линейная интерполяция), q от 0 до 1. */
export function quantile(xs: number[], q: number): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const pos = (s.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}
/**
 * Достижимая цель: немного выше обычного уровня (медианы/среднего), но не выше 75-го перцентиля истории —
 * то есть результата, который уже случался хотя бы в каждой четвёртой смене. Минимум — обычный уровень + шаг.
 */
export function achievableTarget(base: number, history: number[], upliftPct: number, step: number): number {
  const p75 = quantile(history, 0.75);
  const want = base * (1 + upliftPct);
  const capped = p75 > base ? Math.min(want, p75) : want;
  const aboveBase = (Math.floor(base / step + 1e-9) + 1) * step; // ближайший шаг строго выше обычного уровня
  return Math.max(aboveBase, Math.ceil(capped / step - 1e-9) * step);
}
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
/** Понедельник = 0 … воскресенье = 6. */
export function weekday(date: string): number {
  return (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
}
export const WEEKDAYS = ["понедельник", "вторник", "среда", "четверг", "пятница", "суббота", "воскресенье"];
export const WEEKDAYS_SHORT = ["пн", "вт", "ср", "чт", "пт", "сб", "вс"];
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
/** Округление вверх до шага (копейки). */
export const roundTo = (kop: number, step: number) => Math.round(kop / step) * step;

// ───────────── Норма ─────────────

export interface NormInput {
  /** История смен этого кассира (только его чеки). */
  own: ShiftStat[];
  /** Смены коллег (для общих правил и поправки на день недели точки). */
  peers: ShiftStat[];
  date: string;
  outletId: string;
  upliftBp: number;
  defaultNormKop: number;
  overrideKop?: number | null;
}

export interface NormResult {
  normKop: number;
  coldStart: boolean;
  overridden: boolean;
  shifts: number;
  /** Обычный уровень кассира (медиана смен, с поправками) до наценки. */
  usualKop: number;
  weekdayFactor: number;
  seasonFactor: number;
  explain: string;
}

function weekdayFactorOf(stats: ShiftStat[], wd: number, minSamples: number): number | null {
  const all = stats.map((s) => s.revenueKop);
  const same = stats.filter((s) => weekday(s.date) === wd).map((s) => s.revenueKop);
  if (same.length < minSamples || all.length < minSamples * 2) return null;
  const base = mean(all);
  return base > 0 ? clamp(mean(same) / base, 0.6, 1.6) : null;
}

/**
 * Личная норма на смену. По истории кассира: медиана последних 30 смен на этой точке × поправка на день недели
 * × поправка на сезон (последние 28 дней к последним 120) × (1 + наценка). Округление до 100 ₽.
 * До 15 смен — общие правила: средняя смена точки (по всем кассирам) или норма по умолчанию, без наценки, −5%.
 */
export function computeNorm(i: NormInput): NormResult {
  const wd = weekday(i.date);
  const hist = i.own.filter((s) => s.date < i.date && s.revenueKop > 0);
  const atOutlet = hist.filter((s) => s.outletId === i.outletId);
  const own = atOutlet.length >= 5 ? atOutlet : hist;
  const peers = i.peers.filter((s) => s.date < i.date && s.outletId === i.outletId && s.revenueKop > 0);
  if (i.overrideKop && i.overrideKop > 0) {
    return { normKop: i.overrideKop, coldStart: own.length < COLD_START_SHIFTS, overridden: true, shifts: own.length, usualKop: i.overrideKop, weekdayFactor: 1, seasonFactor: 1, explain: "Норму задал руководитель" };
  }
  if (own.length < COLD_START_SHIFTS) {
    const pool = peers.length >= 5 ? peers : [...peers, ...own];
    const wf = weekdayFactorOf(pool, wd, 3) ?? 1;
    const base = pool.length >= 5 ? median(pool.slice(-60).map((s) => s.revenueKop)) : i.defaultNormKop;
    const norm = Math.max(10_000, roundTo(base * wf * 0.95, 10_000));
    return {
      normKop: norm, coldStart: true, overridden: false, shifts: own.length, usualKop: Math.round(base * wf), weekdayFactor: round2(wf), seasonFactor: 1,
      explain: pool.length >= 5 ? `Общие правила: средняя смена точки${wf !== 1 ? ` с поправкой на ${WEEKDAYS_ACC[wd]}` : ""}, −5% для старта` : "Общие правила: норма по умолчанию для новичков",
    };
  }
  const sorted = [...own].sort((a, b) => a.date.localeCompare(b.date));
  const recent = sorted.slice(-30);
  const base = median(recent.map((s) => s.revenueKop));
  const wf = weekdayFactorOf(sorted, wd, 3) ?? weekdayFactorOf([...peers, ...sorted], wd, 3) ?? 1;
  const last = sorted[sorted.length - 1].date;
  const r28 = sorted.filter((s) => daysBetween(s.date, last) < 28).map((s) => s.revenueKop);
  const r120 = sorted.filter((s) => daysBetween(s.date, last) < 120).map((s) => s.revenueKop);
  const sf = r28.length >= 5 && r120.length >= 15 && mean(r120) > 0 ? clamp(mean(r28) / mean(r120), 0.85, 1.15) : 1;
  // Медиана уже отражает недавний уровень: сезонную поправку берём наполовину, чтобы не задирать норму дважды.
  const seasonAdj = 1 + (sf - 1) / 2;
  const usual = base * wf * seasonAdj;
  const norm = Math.max(10_000, roundTo(usual * (1 + i.upliftBp / 10_000), 10_000));
  return {
    normKop: norm, coldStart: false, overridden: false, shifts: own.length, usualKop: Math.round(usual), weekdayFactor: round2(wf), seasonFactor: round2(seasonAdj),
    explain: `Ваш обычный уровень ${wd === 1 ? "во" : "в"} ${WEEKDAYS_ACC[wd]} (${own.length} ${plural(own.length, "смена", "смены", "смен")} в истории) + ${(i.upliftBp / 100).toFixed(0)}%`,
  };
}
const WEEKDAYS_ACC = ["понедельник", "вторник", "среду", "четверг", "пятницу", "субботу", "воскресенье"];
const round2 = (x: number) => Math.round(x * 100) / 100;

// ───────────── Бонусы за норму, границы и лимит бюджета ─────────────

export interface NormBonusRules { normBonusKop: number; tierPctBp: number; tierBonusKop: number }

/** Фиксированные суммы: выполнил норму — бонус; перевыполнил на tierPct — ещё бонус. Никаких процентов от выручки. */
export function normBonus(revenueKop: number, normKop: number, r: NormBonusRules): { base: number; tier: number; total: number; level: 0 | 1 | 2 } {
  if (normKop <= 0 || revenueKop < normKop) return { base: 0, tier: 0, total: 0, level: 0 };
  const tierLine = normKop * (1 + r.tierPctBp / 10_000);
  const tier = r.tierBonusKop > 0 && revenueKop >= tierLine ? r.tierBonusKop : 0;
  return { base: r.normBonusKop, tier, total: r.normBonusKop + tier, level: tier ? 2 : 1 };
}

/** Сумма награды в границах руководителя, кратно 10 ₽. */
export function boundReward(kop: number, minKop: number, maxKop: number): number {
  return roundTo(clamp(kop, minKop, Math.max(minKop, maxKop)), 1000);
}

/** Сколько можно начислить, чтобы не превысить месячный бюджет бонусов. */
export function capToBudget(amountKop: number, budgetKop: number, usedKop: number): { amount: number; capped: boolean } {
  if (amountKop <= 0) return { amount: amountKop, capped: false };
  const left = Math.max(0, budgetKop - usedKop);
  return amountKop > left ? { amount: left, capped: true } : { amount: amountKop, capped: false };
}

// ───────────── База и прогноз ─────────────

export interface BaseRules { payMode: "MONTHLY" | "SHIFT"; baseKop: number }

/** База, заработанная к дате: оклад пропорционально прошедшим дням, ставка — за отработанные смены. */
export function baseEarned(r: BaseRules, p: { shiftsWorked: number; dayOfMonth: number; daysInMonth: number }): number {
  if (r.payMode === "SHIFT") return r.baseKop * p.shiftsWorked;
  return Math.round((r.baseKop * p.dayOfMonth) / p.daysInMonth);
}

export interface ForecastInput {
  base: BaseRules;
  shiftsWorked: number;
  /** Смены по графику до конца месяца (если есть график). */
  shiftsPlannedLeft: number | null;
  /** Плановое число смен в месяц из условий оплаты. */
  plannedShiftsMonth: number | null;
  dayOfMonth: number;
  daysInMonth: number;
  /** Подтверждённые и ожидающие бонусы минус штрафы с начала месяца. */
  bonusesKop: number;
  /** Сколько в среднем коуч предлагает заработать целями за смену. */
  goalPotentialPerShiftKop: number;
  /** Сколько из потенциала целей кассир уже реально берёт (0…1). */
  goalHitRate: number;
  /** Остаток бюджета бонусов на сотрудника. */
  budgetLeftKop: number | null;
  /** Уже начисленное вне бюджета бонусов: оплата доставок курьеру и подтверждённые чаевые. В темп бонусов не входит. */
  extraEarnedKop?: number;
}

export interface Forecast { earnedKop: number; baseKop: number; forecastKop: number; possibleKop: number; shiftsLeft: number }

/** Прогноз к концу месяца при текущем темпе и «возможно, если выполнять цели». */
export function forecastMonth(i: ForecastInput): Forecast {
  const elapsed = Math.max(1, i.dayOfMonth);
  const left = Math.max(0, i.daysInMonth - i.dayOfMonth);
  const pace = Math.round((i.shiftsWorked / elapsed) * left);
  // График важнее плана, план — важнее темпа; если план уже перевыполнен, берём темп.
  const shiftsLeft = i.shiftsPlannedLeft ?? (i.plannedShiftsMonth != null && i.plannedShiftsMonth > i.shiftsWorked ? i.plannedShiftsMonth - i.shiftsWorked : pace);
  const baseNow = baseEarned(i.base, { shiftsWorked: i.shiftsWorked, dayOfMonth: i.dayOfMonth, daysInMonth: i.daysInMonth });
  const baseEnd = i.base.payMode === "SHIFT" ? i.base.baseKop * (i.shiftsWorked + shiftsLeft) : i.base.baseKop;
  const extra = Math.max(0, i.extraEarnedKop ?? 0);
  const earned = baseNow + i.bonusesKop + extra;
  const bonusPace = i.shiftsWorked > 0 ? (i.bonusesKop / i.shiftsWorked) * shiftsLeft : 0;
  let extraBonus = Math.max(0, Math.round(bonusPace));
  let possibleExtra = Math.round(i.goalPotentialPerShiftKop * shiftsLeft * Math.max(0, 1 - clamp(i.goalHitRate, 0, 1)));
  if (i.budgetLeftKop != null) {
    extraBonus = Math.min(extraBonus, i.budgetLeftKop);
    possibleExtra = Math.min(possibleExtra, Math.max(0, i.budgetLeftKop - extraBonus));
  }
  const forecast = baseEnd + i.bonusesKop + extra + extraBonus;
  return { earnedKop: earned, baseKop: baseNow, forecastKop: forecast, possibleKop: forecast + possibleExtra, shiftsLeft };
}

// ───────────── Профиль кассира ─────────────

export interface WindowStats { revenueKop: number; receipts: number; avgCheckKop: number; shareBp: number }
export interface Profile {
  shifts: number;
  coldStart: boolean;
  avgRevenueKop: number;
  avgCheckKop: number;
  receiptsPerShift: number;
  byWeekday: { wd: number; avgRevenueKop: number; shifts: number }[];
  byWindow: Record<WindowKey, WindowStats>;
  peerByWindow: Record<WindowKey, WindowStats>;
  /** Доля категории в выручке кассира и коллег, б.п. */
  categories: { name: string; shareBp: number; peerShareBp: number }[];
  bestHour: number | null;
  strengths: string[];
  weaknesses: string[];
}

function windowStats(stats: ShiftStat[]): Record<WindowKey, WindowStats> {
  const acc: Record<WindowKey, { r: number; n: number }> = { morning: { r: 0, n: 0 }, day: { r: 0, n: 0 }, evening: { r: 0, n: 0 } };
  let total = 0;
  for (const s of stats) for (const [h, v] of Object.entries(s.data.hours)) { const w = windowOf(Number(h)); acc[w].r += v.r; acc[w].n += v.n; total += v.r; }
  const out = {} as Record<WindowKey, WindowStats>;
  for (const k of WINDOW_KEYS) out[k] = { revenueKop: acc[k].r, receipts: acc[k].n, avgCheckKop: acc[k].n ? Math.round(acc[k].r / acc[k].n) : 0, shareBp: total ? Math.round((acc[k].r / total) * 10_000) : 0 };
  return out;
}

function categoryShares(stats: ShiftStat[]): Map<string, number> {
  const m = new Map<string, number>();
  let total = 0;
  for (const s of stats) for (const [c, v] of Object.entries(s.data.categories)) { m.set(c, (m.get(c) ?? 0) + v); total += v; }
  const out = new Map<string, number>();
  for (const [c, v] of m) out.set(c, total ? Math.round((v / total) * 10_000) : 0);
  return out;
}

const rub = (kop: number) => `${Math.round(kop / 100).toLocaleString("ru-RU")} ₽`;

/** Сильные и слабые стороны кассира по всей его истории в сравнении с коллегами той же точки. */
export function buildProfile(own: ShiftStat[], peers: ShiftStat[]): Profile {
  const shifts = own.length;
  const revenue = own.reduce((a, s) => a + s.revenueKop, 0);
  const receipts = own.reduce((a, s) => a + s.receipts, 0);
  const byWd = Array.from({ length: 7 }, (_, wd) => {
    const xs = own.filter((s) => weekday(s.date) === wd);
    return { wd, avgRevenueKop: Math.round(mean(xs.map((s) => s.revenueKop))), shifts: xs.length };
  });
  const byWindow = windowStats(own);
  const peerByWindow = windowStats(peers);
  const mine = categoryShares(own), theirs = categoryShares(peers);
  const categories = [...new Set([...mine.keys(), ...theirs.keys()])]
    .map((name) => ({ name, shareBp: mine.get(name) ?? 0, peerShareBp: theirs.get(name) ?? 0 }))
    .sort((a, b) => b.shareBp - a.shareBp);
  const hourRev = new Map<number, number>();
  for (const s of own) for (const [h, v] of Object.entries(s.data.hours)) hourRev.set(Number(h), (hourRev.get(Number(h)) ?? 0) + v.r);
  const bestHour = hourRev.size ? [...hourRev.entries()].sort((a, b) => b[1] - a[1])[0][0] : null;

  const strengths: string[] = [], weaknesses: string[] = [];
  const avgCheck = receipts ? Math.round(revenue / receipts) : 0;
  const peerReceipts = peers.reduce((a, s) => a + s.receipts, 0);
  const peerAvgCheck = peerReceipts ? Math.round(peers.reduce((a, s) => a + s.revenueKop, 0) / peerReceipts) : 0;
  if (shifts >= COLD_START_SHIFTS) {
    for (const k of WINDOW_KEYS) {
      const me = byWindow[k], them = peerByWindow[k];
      if (me.receipts < 20 || them.receipts < 20 || !them.avgCheckKop) continue;
      const d = me.avgCheckKop / them.avgCheckKop - 1;
      if (d >= 0.05) strengths.push(`Средний чек ${WINDOWS[k].label} ${rub(me.avgCheckKop)} — выше, чем у коллег (${rub(them.avgCheckKop)})`);
      else if (d <= -0.05) weaknesses.push(`Средний чек ${WINDOWS[k].label} ${rub(me.avgCheckKop)} — ниже, чем у коллег (${rub(them.avgCheckKop)})`);
    }
    for (const c of categories) {
      if (c.peerShareBp < 300 && c.shareBp < 300) continue;
      if (c.shareBp >= c.peerShareBp * 1.2 && c.shareBp - c.peerShareBp >= 150) strengths.push(`Хорошо продаёт «${c.name}»: ${(c.shareBp / 100).toFixed(0)}% выручки против ${(c.peerShareBp / 100).toFixed(0)}% у коллег`);
      else if (c.shareBp <= c.peerShareBp * 0.8 && c.peerShareBp - c.shareBp >= 150) weaknesses.push(`«${c.name}» продаётся меньше, чем у коллег: ${(c.shareBp / 100).toFixed(0)}% выручки против ${(c.peerShareBp / 100).toFixed(0)}%`);
    }
    const days = byWd.filter((d) => d.shifts >= 3).sort((a, b) => b.avgRevenueKop - a.avgRevenueKop);
    if (days.length >= 3) strengths.push(`Лучший день — ${WEEKDAYS[days[0].wd]}: в среднем ${rub(days[0].avgRevenueKop)} за смену`);
    if (bestHour !== null) strengths.push(`Пик продаж — с ${bestHour}:00 до ${bestHour + 1}:00`);
    if (peerAvgCheck && avgCheck && avgCheck < peerAvgCheck * 0.95 && !weaknesses.some((w) => w.startsWith("Средний чек"))) weaknesses.push(`Средний чек ${rub(avgCheck)} — ниже среднего по точке (${rub(peerAvgCheck)})`);
  }
  return {
    shifts, coldStart: shifts < COLD_START_SHIFTS, avgRevenueKop: shifts ? Math.round(revenue / shifts) : 0, avgCheckKop: avgCheck,
    receiptsPerShift: shifts ? Math.round(receipts / shifts) : 0, byWeekday: byWd, byWindow, peerByWindow, categories, bestHour,
    strengths: strengths.slice(0, 4), weaknesses: weaknesses.slice(0, 4),
  };
}

// ───────────── Цели смены ─────────────

export type GoalKind = "PRODUCT_QTY" | "AVG_CHECK" | "RECEIPTS" | "CATEGORY_REVENUE" | "WEAK_SPOT" | "EXPIRY_SELL";
export interface GoalParams {
  window?: WindowKey | null;
  product?: string;
  category?: string;
  /** Цель: штук, копеек среднего чека, чеков или копеек выручки категории. */
  target: number;
  /** Минимум чеков в окне, чтобы средний чек засчитался. */
  minReceipts?: number;
  /** Слабое место: показатель (ITEMS, ATTACH, …); цель в его единицах (сотые, б.п. или копейки), направление «меньше — лучше». */
  metric?: string;
  down?: boolean;
  /** Сроки годности: товар, срок, бонус и себестоимость штуки, копейки. */
  itemId?: string;
  until?: string;
  unitBonusKop?: number;
  unitCostKop?: number;
  /** Минимум для засчитывания (чеков или чеков с напитком). */
  minBase?: number;
}
export interface GoalDraft { kind: GoalKind; title: string; params: GoalParams; rewardKop: number; reason: string; dedupeKey?: string | null }

/**
 * Одна живая цель каждого вида на кассира и день. При гонке создания оставляем самую раннюю.
 * Дополнительный ключ — userId и дата, чтобы в списке команды не схлопнуть цели разных людей.
 */
export function uniqueLiveGoals<T extends { id: string; kind: string; status: string; createdAt?: Date | string; userId?: string; date?: string | Date | null; dedupeKey?: string | null }>(goals: T[]): T[] {
  const rank = (g: T) => `${g.createdAt instanceof Date ? g.createdAt.toISOString() : g.createdAt ?? ""}|${g.id}`;
  const dateOf = (d: T["date"]) => (d instanceof Date ? d.toISOString().slice(0, 10) : d ?? "");
  const statusRank: Record<string, number> = { ACHIEVED: 0, ACTIVE: 1, PROPOSED: 2, MISSED: 3 };
  const keep = new Map<string, T>();
  for (const g of goals) {
    if (g.status === "DISABLED" || statusRank[g.status] == null) continue;
    const key = `${g.userId ?? ""}|${dateOf(g.date)}|${g.kind}|${g.dedupeKey ?? ""}`;
    const prev = keep.get(key);
    const better = prev && ((statusRank[g.status] - statusRank[prev.status]) < 0 || (g.status === prev.status && rank(g) < rank(prev)));
    if (!prev || better) keep.set(key, g);
  }
  const ids = new Set([...keep.values()].map((g) => g.id));
  return goals.filter((g) => ids.has(g.id));
}


export interface GoalRules {
  goalRewardKop: number;
  minBonusKop: number;
  maxBonusKop: number;
  goalsPerShift: number;
  /** Сколько бюджета бонусов можно потратить на цели этой смены (null — без ограничения). */
  shiftBudgetKop: number | null;
}

/** Среднее количество товара в окне за смену по истории (только смены, где товар продавался или был в ассортименте коллег). */
function avgQty(stats: ShiftStat[], product: string, w: WindowKey): number {
  if (!stats.length) return 0;
  return stats.reduce((a, s) => a + (s.data.products[product]?.w[w] ?? 0), 0) / stats.length;
}

function topProduct(stats: ShiftStat[], filter: (name: string, cat: string | null | undefined) => boolean, w: WindowKey): string | null {
  const m = new Map<string, number>();
  for (const s of stats) for (const [n, p] of Object.entries(s.data.products)) if (filter(n, p.c) && (p.w[w] ?? 0) > 0) m.set(n, (m.get(n) ?? 0) + (p.w[w] ?? 0));
  return m.size ? [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0] : null;
}

const WEIGHT_RE = /весов/i;

/** Средний чек в окне по каждой смене истории (смены, где в окне было хотя бы 3 чека). */
function windowAvgChecks(stats: ShiftStat[], w: WindowKey): number[] {
  const out: number[] = [];
  for (const s of stats) {
    let r = 0, n = 0;
    for (const [h, v] of Object.entries(s.data.hours)) if (windowOf(Number(h)) === w) { r += v.r; n += v.n; }
    if (n >= 3) out.push(r / n);
  }
  return out;
}

/**
 * 2–3 конкретные цели на смену в слабые места кассира. Цели достижимые: на 10–25% выше его обычного уровня.
 * Награда — фиксированная сумма в границах руководителя, общая сумма целей не превышает бюджет смены.
 */
export function generateGoals(profile: Profile, own: ShiftStat[], peers: ShiftStat[], rules: GoalRules): GoalDraft[] {
  const drafts: (GoalDraft & { weight: number })[] = [];
  const reward = (mult: number) => boundReward(Math.round(rules.goalRewardKop * mult), rules.minBonusKop, rules.maxBonusKop);
  const recentOwn = [...own].sort((a, b) => a.date.localeCompare(b.date)).slice(-30);
  const pool = profile.coldStart ? peers : recentOwn;

  // 1) Средний чек в самом слабом окне (по сравнению с коллегами или, на старте, с точкой).
  const windowGaps = WINDOW_KEYS.map((k) => {
    const me = profile.byWindow[k], them = profile.peerByWindow[k];
    const base = profile.coldStart || me.receipts < 20 ? them.avgCheckKop : me.avgCheckKop;
    const gap = them.avgCheckKop && me.avgCheckKop && !profile.coldStart ? me.avgCheckKop / them.avgCheckKop : 1;
    return { k, base, gap, receipts: profile.coldStart ? them.receipts : me.receipts };
  }).filter((x) => x.base > 0 && x.receipts >= 10);
  if (windowGaps.length) {
    const weakest = [...windowGaps].sort((a, b) => a.gap - b.gap || a.base - b.base)[0];
    const history = windowAvgChecks(profile.coldStart || profile.byWindow[weakest.k].receipts < 20 ? peers : recentOwn, weakest.k);
    const target = achievableTarget(weakest.base, history, 0.06, 1000);
    drafts.push({
      kind: "AVG_CHECK", weight: weakest.gap < 0.95 ? 3 : 1.5,
      title: `Подними средний чек ${WINDOWS[weakest.k].label} до ${rub(target)}`,
      params: { window: weakest.k, target, minReceipts: 5 },
      rewardKop: reward(1.35),
      reason: profile.coldStart ? `Средний чек точки ${WINDOWS[weakest.k].label} — ${rub(weakest.base)}` : `Ваш средний чек ${WINDOWS[weakest.k].label} — ${rub(weakest.base)}${weakest.gap < 1 ? `, у коллег — ${rub(profile.peerByWindow[weakest.k].avgCheckKop)}` : ""}`,
    });
  }

  // 2) Штучный товар из самой «недопроданной» категории в окне, где его покупают чаще всего.
  const weakCats = profile.categories.filter((c) => c.peerShareBp > 0).sort((a, b) => (a.shareBp / Math.max(1, a.peerShareBp)) - (b.shareBp / Math.max(1, b.peerShareBp)));
  for (const cat of profile.coldStart ? profile.categories.slice(0, 3) : weakCats.slice(0, 3)) {
    let best: { name: string; w: WindowKey; q: number } | null = null;
    for (const w of WINDOW_KEYS) {
      const name = topProduct(peers.length ? peers : own, (n, c) => (c ?? "Без категории") === cat.name && !WEIGHT_RE.test(n), w);
      if (!name) continue;
      const q = avgQty(pool, name, w);
      if (!best || q > best.q) best = { name, w, q };
    }
    if (!best || best.q < 1) continue;
    const history = pool.map((x) => x.data.products[best.name]?.w[best.w] ?? 0);
    const target = Math.max(2, achievableTarget(best.q, history, 0.2, 1));
    drafts.push({
      kind: "PRODUCT_QTY", weight: profile.coldStart ? 1 : 2.5,
      title: `Продай ${target} шт «${best.name}» ${WINDOWS[best.w].label}`,
      params: { window: best.w, product: best.name, target },
      rewardKop: reward(1),
      reason: profile.coldStart ? `Обычно на точке продают ~${best.q.toFixed(0)} шт ${WINDOWS[best.w].label}` : `Категория «${cat.name}» у вас ${(cat.shareBp / 100).toFixed(0)}% выручки, у коллег ${(cat.peerShareBp / 100).toFixed(0)}%; обычно вы продаёте ~${best.q.toFixed(0)} шт ${WINDOWS[best.w].label}`,
    });
    break;
  }

  // 3) Число чеков в самом сильном окне (закрепить сильную сторону) — если чеков меньше, чем у коллег.
  const receiptsBase = profile.coldStart ? median(peers.map((s) => s.receipts)) : median(recentOwn.map((s) => s.receipts));
  const peerReceipts = median(peers.map((s) => s.receipts));
  if (receiptsBase > 0) {
    const target = achievableTarget(receiptsBase, (profile.coldStart ? peers : recentOwn).map((x) => x.receipts), 0.05, 1);
    drafts.push({
      kind: "RECEIPTS", weight: !profile.coldStart && peerReceipts && receiptsBase < peerReceipts * 0.95 ? 2 : 1,
      title: `Пробей не меньше ${target} ${plural(target, "чека", "чеков", "чеков")} за день`,
      params: { window: null, target },
      rewardKop: reward(0.7),
      reason: profile.coldStart ? `На точке обычно ${Math.round(peerReceipts)} чеков за смену` : `Обычно у вас ${Math.round(receiptsBase)} чеков за смену${peerReceipts ? `, у коллег ${Math.round(peerReceipts)}` : ""}`,
    });
  }

  drafts.sort((a, b) => b.weight - a.weight);
  const picked = drafts.slice(0, clamp(rules.goalsPerShift, 1, 3));
  // Бюджет смены: если целей дороже, пропорционально уменьшаем, но не ниже минимума; не влезает — убираем последние.
  if (rules.shiftBudgetKop != null) {
    let total = picked.reduce((a, g) => a + g.rewardKop, 0);
    if (total > rules.shiftBudgetKop) {
      const k = rules.shiftBudgetKop / total;
      for (const g of picked) g.rewardKop = Math.max(rules.minBonusKop, roundTo(Math.floor(g.rewardKop * k), 1000));
      total = picked.reduce((a, g) => a + g.rewardKop, 0);
      while (picked.length && total > rules.shiftBudgetKop) total -= picked.pop()!.rewardKop;
    }
  }
  return picked.map(({ weight: _w, ...g }) => g); // eslint-disable-line @typescript-eslint/no-unused-vars
}

// ───────────── Прогресс целей и разбор смены ─────────────

export interface GoalProgress { current: number; target: number; pct: number; done: boolean; label: string }

/** Прогресс цели по итогам (или текущему состоянию) смены кассира. */
export function goalProgress(kind: GoalKind, p: GoalParams, d: { revenueKop: number; receipts: number; data: ShiftData }): GoalProgress {
  let current = 0;
  let label = "";
  if (kind === "WEAK_SPOT") return spotGoalProgress(p, d.data);
  if (kind === "PRODUCT_QTY" || kind === "EXPIRY_SELL") {
    const pr = d.data.products[p.product ?? ""];
    current = pr ? (p.window ? pr.w[p.window] ?? 0 : pr.q) : 0;
    current = Math.max(0, Math.floor(current));
    label = `${current} из ${p.target} шт`;
  } else if (kind === "AVG_CHECK") {
    let r = 0, n = 0;
    for (const [h, v] of Object.entries(d.data.hours)) if (!p.window || windowOf(Number(h)) === p.window) { r += v.r; n += v.n; }
    current = n ? Math.round(r / n) : 0;
    const enough = n >= (p.minReceipts ?? 5);
    label = n ? `${rub(current)} из ${rub(p.target)}${enough ? "" : ` (чеков ${n}, нужно от ${p.minReceipts ?? 5})`}` : "чеков пока нет";
    const pct = p.target ? Math.min(100, Math.round((current / p.target) * 100)) : 0;
    return { current, target: p.target, pct, done: enough && current >= p.target, label };
  } else if (kind === "RECEIPTS") {
    current = d.receipts;
    label = `${current} из ${p.target} ${plural(p.target, "чека", "чеков", "чеков")}`;
  } else if (kind === "CATEGORY_REVENUE") {
    current = d.data.categories[p.category ?? ""] ?? 0;
    label = `${rub(current)} из ${rub(p.target)}`;
  }
  const pct = p.target ? Math.min(100, Math.round((current / p.target) * 100)) : 0;
  return { current, target: p.target, pct, done: current >= p.target, label };
}

/**
 * Сколько платим по цели. Обычные цели — всё или ничего. Цель по сроку годности — за каждую проданную штуку (до цели),
 * поэтому частично проданное тоже оплачивается: деньги берутся из того, что иначе ушло бы в списание.
 */
export function goalPayout(kind: GoalKind, p: GoalParams, rewardKop: number, prog: GoalProgress): number {
  if (kind === "EXPIRY_SELL") return Math.max(0, Math.min(prog.current, p.target)) * (p.unitBonusKop ?? Math.round(rewardKop / Math.max(1, p.target)));
  return prog.done ? rewardKop : 0;
}

export interface RecapFacts {
  revenueKop: number;
  normKop: number | null;
  receipts: number;
  avgCheckKop: number;
  earnedKop: number;
  goals: { title: string; done: boolean; rewardKop: number; label: string }[];
  bestHour: number | null;
  tip: string;
}

/** Совет на завтра: по самой недовыполненной цели, иначе по слабому месту профиля. */
export function recapTip(goals: { kind: GoalKind; params: GoalParams; progress: GoalProgress }[], profile: Profile | null, shift?: { revenueKop: number; normKop: number; receipts: number }): string {
  if (shift && shift.receipts < 10 && shift.revenueKop < shift.normKop) return "Смена была короткой — по нескольким чекам выводы делать рано. На полной смене ориентируйтесь на норму и цели коуча.";
  const missed = goals.filter((g) => !g.progress.done).sort((a, b) => a.progress.pct - b.progress.pct)[0];
  if (missed) {
    if (missed.kind === "AVG_CHECK") return `Чтобы поднять средний чек ${missed.params.window ? WINDOWS[missed.params.window].label : ""}, предлагайте к выпечке напиток или второй товар: «Возьмёте капучино к круассану?»`.replace(/\s+/g, " ");
    if (missed.kind === "PRODUCT_QTY") return `«${missed.params.product}» лучше продаётся, когда его видно: держите его на первой полке и предлагайте первым ${missed.params.window ? WINDOWS[missed.params.window].label : ""}.`.replace(/\s+\./, ".");
    if (missed.kind === "RECEIPTS") return "Больше чеков — быстрее очередь: заранее пакуйте ходовой хлеб и держите сдачу под рукой в часы пик.";
  }
  if (profile?.weaknesses.length) return `Над чем поработать: ${profile.weaknesses[0].charAt(0).toLowerCase()}${profile.weaknesses[0].slice(1)}.`;
  if (shift && shift.revenueKop < shift.normKop) return "До нормы не хватило: в часы пик предлагайте второй товар к покупке, в тихие часы — выпечку с витрины и новинки.";
  return "Отличная смена — держите тот же темп и предлагайте покупателям новинки.";
}

export function recapText(f: RecapFacts): string {
  const parts: string[] = [];
  parts.push(`Выручка ${rub(f.revenueKop)}${f.normKop ? ` при норме ${rub(f.normKop)}${f.revenueKop >= f.normKop ? " — норма выполнена" : ` — до нормы не хватило ${rub(f.normKop - f.revenueKop)}`}` : ""}.`);
  parts.push(`${f.receipts} ${plural(f.receipts, "чек", "чека", "чеков")}, средний чек ${rub(f.avgCheckKop)}.`);
  const done = f.goals.filter((g) => g.done);
  if (f.goals.length) parts.push(`Цели: выполнено ${done.length} из ${f.goals.length}${done.length ? ` (+${rub(done.reduce((a, g) => a + g.rewardKop, 0))})` : ""}.`);
  if (f.earnedKop > 0) parts.push(`Бонусы за смену: +${rub(f.earnedKop)}.`);
  if (f.bestHour !== null) parts.push(`Лучший час — ${f.bestHour}:00–${f.bestHour + 1}:00.`);
  parts.push(`Совет: ${f.tip}`);
  return parts.join(" ");
}

/** Факты для модели — суммы в рублях, чтобы копейки не принимались за рубли. */
export function readableCoachFacts(facts: unknown): string {
  const raw = typeof facts === "string" ? (() => { try { return JSON.parse(facts) as unknown; } catch { return facts; } })() : facts;
  if (raw == null || typeof raw !== "object") return String(facts ?? "");
  const o = raw as Record<string, unknown>;
  const lines: string[] = [];
  const rubField = (key: string, label: string) => {
    if (typeof o[key] === "number") lines.push(`${label}: ${rub(o[key] as number)}`);
  };
  rubField("revenueKop", "выручка");
  if (typeof o.normKop === "number") rubField("normKop", "норма");
  if (typeof o.receipts === "number") lines.push(`чеков: ${o.receipts}`);
  rubField("avgCheckKop", "средний чек");
  rubField("earnedKop", "бонус за смену");
  if (Array.isArray(o.goals)) {
    const goals = o.goals as { title?: string; done?: boolean; rewardKop?: number; label?: string }[];
    lines.push("цели: " + goals.map((g) => {
      const reward = typeof g.rewardKop === "number" ? ` (${g.done ? "+" : ""}${rub(g.rewardKop)})` : "";
      return `${g.title ?? "?"}: ${g.done ? "выполнена" : "не выполнена"}${g.label ? `, ${g.label}` : ""}${reward}`;
    }).join("; "));
  }
  if (typeof o.bestHour === "number") lines.push(`лучший час: ${o.bestHour}:00`);
  if (typeof o.tip === "string" && o.tip) lines.push(`совет: ${o.tip}`);
  if (typeof o.shifts === "number") lines.push(`смен в истории: ${o.shifts}`);
  if (Array.isArray(o.strengths) && o.strengths.length) lines.push(`сильные стороны: ${(o.strengths as string[]).join("; ")}`);
  if (Array.isArray(o.weaknesses) && o.weaknesses.length) lines.push(`где подтянуть: ${(o.weaknesses as string[]).join("; ")}`);
  return lines.join(". ") || (typeof facts === "string" ? facts : JSON.stringify(facts));
}

export function profileText(p: Profile, name: string): string {
  if (p.coldStart) return `${name}, у вас ${p.shifts} ${plural(p.shifts, "смена", "смены", "смен")} в истории. Пока коуч работает по общим правилам точки; личный разбор станет точнее примерно после ${COLD_START_SHIFTS}–20 смен.`;
  const s = p.strengths[0] ? `Сильная сторона: ${lower(p.strengths[0])}.` : "";
  const w = p.weaknesses[0] ? ` Где можно заработать больше: ${lower(p.weaknesses[0])}.` : "";
  return `${name}, по ${p.shifts} ${plural(p.shifts, "смене", "сменам", "сменам")}: в среднем ${rub(p.avgRevenueKop)} за смену, ${p.receiptsPerShift} чеков, средний чек ${rub(p.avgCheckKop)}. ${s}${w}`.trim();
}
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
export function plural(n: number, one: string, few: string, many: string) {
  const a = Math.abs(n) % 100, b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b > 1 && b < 5) return few;
  if (b === 1) return one;
  return many;
}

// ───────────── Показатели ролей ─────────────

export interface RoleMetric { key: string; role: string; label: string; unit: string; auto: boolean; defaultRewardKop: number; source: string }

/** Готовый список показателей. auto — считается по данным системы, иначе подтверждает руководитель через задачу. */
export const ROLE_METRICS: RoleMetric[] = [
  { key: "baker.batch_clean", role: "BAKER", label: "Партия без брака и с полным выходом", unit: "за партию", auto: true, defaultRewardKop: 5000, source: "Производство: выполненные задания пекаря, брак = 0, выход ≥ плана" },
  { key: "storekeeper.stocktake_clean", role: "STOREKEEPER", label: "Инвентаризация без расхождений", unit: "за инвентаризацию", auto: true, defaultRewardKop: 30000, source: "Склад: проведённая инвентаризация, расхождение каждой позиции не больше 1%" },
  { key: "courier.on_time", role: "COURIER", label: "Доставка вовремя", unit: "за доставку", auto: true, defaultRewardKop: 3000, source: "Доставка: доставлено не позже 15 минут после назначенного времени" },
  { key: "technologist.new_recipe", role: "TECHNOLOGIST", label: "Новая техкарта запущена в продажу", unit: "за техкарту", auto: false, defaultRewardKop: 50000, source: "Задача с этим показателем, подтверждает руководитель" },
  { key: "manager.outlet_plan", role: "OUTLET_MANAGER", label: "План выручки точки за неделю", unit: "за неделю", auto: false, defaultRewardKop: 100000, source: "Задача с этим показателем, подтверждает руководитель" },
  { key: "seller.showcase", role: "SELLER", label: "Витрина и чистота по чек-листу", unit: "за смену", auto: false, defaultRewardKop: 10000, source: "Задача с этим показателем, подтверждает руководитель" },
  { key: "any.mentoring", role: "*", label: "Обучение нового сотрудника", unit: "за стажёра", auto: false, defaultRewardKop: 50000, source: "Задача с этим показателем, подтверждает руководитель" },
];

export function metricsForRole(role: string): RoleMetric[] {
  return ROLE_METRICS.filter((m) => m.role === role || m.role === "*");
}

/** Партия засчитывается: выполнена, брака нет, выход не ниже плана. */
export function batchClean(t: { status: string; plannedQty: number; actualQty: number | null; defectQty: number | null }): boolean {
  return t.status === "DONE" && (t.defectQty ?? 0) === 0 && (t.actualQty ?? 0) >= t.plannedQty && t.plannedQty > 0;
}

/** Инвентаризация без расхождений: по каждой позиции |факт − учёт| ≤ 1% от учётного количества. */
export function stocktakeClean(lines: { expectedMilli: number; actualMilli: number | null }[]): boolean {
  if (!lines.length) return false;
  return lines.every((l) => l.actualMilli !== null && Math.abs(l.actualMilli - l.expectedMilli) <= Math.max(Math.abs(l.expectedMilli) * 0.01, 0));
}

/** Доставка вовремя: доставлено не позже 15 минут после назначенного времени. */
export function deliveryOnTime(d: { status: string; scheduledAt: Date | null; deliveredAt: Date | null }): boolean {
  return d.status === "DELIVERED" && !!d.scheduledAt && !!d.deliveredAt && d.deliveredAt.getTime() <= d.scheduledAt.getTime() + 15 * 60_000;
}
