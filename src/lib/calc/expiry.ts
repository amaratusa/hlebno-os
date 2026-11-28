/**
 * Сроки годности и цели смены «продайте до срока»: партии по движениям склада (FEFO), что не успеет разойтись,
 * бонус за штуку из сэкономленного списания, деление между кассирами, лимиты целей на смену и бюджет.
 * Все суммы — целые копейки, количества — в штуках (в движениях — тысячные доли).
 */
import { movementDelta, type MovementKind } from "./stock";
import type { GoalDraft } from "./earnings";

export interface BatchMovement {
  type: MovementKind;
  warehouseId: string;
  toWarehouseId: string | null;
  qtyMilli: number;
  /** YYYY-MM-DD */
  expiryDate: string | null;
  batchCode: string | null;
}

/** Остаток партии: срок и количество в тысячных. expiry = null — остаток без срока годности. */
export interface Layer { expiry: string | null; batch: string | null; qtyMilli: number }

const INFLOW_WITH_BATCH: MovementKind[] = ["RECEIPT", "PRODUCTION_IN", "TRANSFER"];

const byExpiry = (a: Layer, b: Layer) => (a.expiry ?? "9999-12-31").localeCompare(b.expiry ?? "9999-12-31") || (a.batch ?? "").localeCompare(b.batch ?? "");

/**
 * Остатки по партиям из движений склада. Приходы со сроком — партии; весь расход (продажа, списание, перемещение, минус по инвентаризации)
 * забирает самые ранние сроки первыми — это и есть FEFO. Остаток без срока (возврат покупателя, входящий остаток) уходит последним.
 */
export function deriveLayers(moves: BatchMovement[], warehouseId: string): { layers: Layer[]; onHandMilli: number } {
  const dated = new Map<string, Layer>();
  let undated = 0, out = 0;
  for (const m of moves) {
    const d = movementDelta({ type: m.type, warehouseId: m.warehouseId, toWarehouseId: m.toWarehouseId, itemId: "", qtyMilli: m.qtyMilli }, warehouseId);
    if (d > 0) {
      if (m.expiryDate && INFLOW_WITH_BATCH.includes(m.type)) {
        const k = `${m.expiryDate}|${m.batchCode ?? ""}`;
        const cur = dated.get(k) ?? { expiry: m.expiryDate, batch: m.batchCode, qtyMilli: 0 };
        cur.qtyMilli += d;
        dated.set(k, cur);
      } else undated += d;
    } else if (d < 0) out += -d;
  }
  const layers = [...dated.values()].sort(byExpiry);
  let left = out;
  for (const l of layers) { const take = Math.min(l.qtyMilli, left); l.qtyMilli -= take; left -= take; }
  const rest = Math.max(0, undated - left);
  const result = layers.filter((l) => l.qtyMilli > 0);
  if (rest > 0) result.push({ expiry: null, batch: null, qtyMilli: rest });
  return { layers: result, onHandMilli: result.reduce((a, l) => a + l.qtyMilli, 0) };
}

/** Расход по FEFO: сначала партии с ближайшим сроком, потом без срока; всё, что сверх остатка, — без партии. */
export function fefoAllocate(layers: Layer[], qtyMilli: number): { batch: string | null; expiry: string | null; qtyMilli: number }[] {
  const out: { batch: string | null; expiry: string | null; qtyMilli: number }[] = [];
  let left = qtyMilli;
  for (const l of [...layers].sort(byExpiry)) {
    if (left <= 0) break;
    const take = Math.min(l.qtyMilli, left);
    if (take > 0) { out.push({ batch: l.batch, expiry: l.expiry, qtyMilli: take }); left -= take; }
  }
  if (left > 0) out.push({ batch: null, expiry: null, qtyMilli: left });
  return out;
}

export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
const MONTHS_GEN = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
export const ruDate = (d: string) => `${Number(d.slice(8, 10))} ${MONTHS_GEN[Number(d.slice(5, 7)) - 1]}`;
const rub = (kop: number) => `${Math.round(kop / 100).toLocaleString("ru-RU")} ₽`;

// ───────────── Что не успеет разойтись ─────────────

export interface ExpiryItem {
  itemId: string;
  productId?: string;
  name: string;
  unit: string;
  product: string;
  category: string | null;
  costKop: number;
  priceKop: number | null;
  /** Продаётся штук в день (по продажам последних недель). */
  velocityPerDay: number;
  layers: Layer[];
}

export interface RiskBatch { expiry: string; batch: string | null; qty: number; daysAvail: number; risk: number }

/**
 * Партии в горизонте срока и сколько штук из них не успеет продаться. Продажи идут по FEFO: ранние партии разбирают поток первыми,
 * поэтому для партии доступно (дней до срока включительно × продажи в день) минус всё, что лежит перед ней.
 * Просроченное в расчёт не берём — оно только в списание.
 */
export function riskOf(layers: Layer[], velocityPerDay: number, today: string, horizonDays: number): { batches: RiskBatch[]; expiredUnits: number } {
  const dated = layers.filter((l) => l.expiry).sort(byExpiry);
  let cum = 0, expiredMilli = 0;
  const batches: RiskBatch[] = [];
  for (const l of dated) {
    const left = daysBetween(today, l.expiry!);
    if (left < 0) { expiredMilli += l.qtyMilli; continue; }
    cum += l.qtyMilli / 1000;
    if (left > horizonDays) continue;
    const daysAvail = left + 1;
    const qty = l.qtyMilli / 1000;
    const risk = Math.max(0, Math.min(qty, cum - velocityPerDay * daysAvail));
    batches.push({ expiry: l.expiry!, batch: l.batch, qty, daysAvail, risk });
  }
  return { batches, expiredUnits: expiredMilli / 1000 };
}

/** Бонус за штуку: доля себестоимости (то, что иначе ушло бы в списание), в границах, кратно 5 ₽. 0 — платить нечем. */
export function unitBonus(costKop: number, shareBp: number, minKop: number, maxKop: number): number {
  if (costKop <= 0) return 0;
  const raw = (costKop * shareBp) / 10_000;
  let b = Math.round(Math.min(Math.max(raw, minKop), Math.max(minKop, maxKop)) / 500) * 500;
  // Платим не больше 60% от того, что иначе ушло бы в списание, — чтобы выигрыш оставался у точки.
  if (b > costKop * 0.6) b = Math.floor((costKop * 0.6) / 500) * 500;
  return b >= minKop ? b : 0;
}

export interface ExpiryPlanItem {
  itemId: string;
  productId?: string;
  product: string;
  unit: string;
  category: string | null;
  /** Ближайший срок среди партий, которые не успеют разойтись. */
  until: string;
  daysAvail: number;
  /** Сколько штук всего не успеет разойтись и сколько просить продать сегодня. */
  riskUnits: number;
  todayUnits: number;
  onHandUnits: number;
  unitBonusKop: number;
  unitCostKop: number;
  priceKop: number | null;
  velocityPerDay: number;
  expiredUnits: number;
}

export interface PlanOptions {
  today: string;
  horizonDays: number;
  /** Свои сроки по категориям: { «Рыба»: 3 }. */
  categoryDays?: Record<string, number> | null;
  shareBp: number;
  minUnitKop: number;
  maxUnitKop: number;
}

export const horizonFor = (category: string | null, o: Pick<PlanOptions, "horizonDays" | "categoryDays">) => {
  const v = category && o.categoryDays ? o.categoryDays[category] : undefined;
  return v != null && Number.isFinite(v) && v >= 0 ? Math.floor(v) : o.horizonDays;
};

/** Сколько просить продать сегодня: риск, разложенный на первую половину оставшихся дней (потом поток непредсказуем). */
export function todayUnitsOf(riskUnits: number, daysAvail: number): number {
  const total = Math.ceil(riskUnits - 1e-9);
  if (total <= 0) return 0;
  return Math.max(1, Math.min(total, Math.ceil(total / Math.max(1, Math.ceil(daysAvail / 2)))));
}

/** Товары, по которым нужна цель: ближайший срок — первым, при равенстве — где больше денег. */
export function planExpiry(items: ExpiryItem[], o: PlanOptions): ExpiryPlanItem[] {
  const out: ExpiryPlanItem[] = [];
  for (const it of items) {
    const horizon = horizonFor(it.category, o);
    const { batches, expiredUnits } = riskOf(it.layers, it.velocityPerDay, o.today, horizon);
    const risky = batches.filter((b) => b.risk > 0.0001);
    if (!risky.length) continue;
    const riskUnits = risky.reduce((a, b) => a + b.risk, 0);
    const first = risky[0];
    const bonus = unitBonus(it.costKop, o.shareBp, o.minUnitKop, o.maxUnitKop);
    if (bonus <= 0) continue;
    const todayUnits = todayUnitsOf(riskUnits, first.daysAvail);
    if (todayUnits <= 0) continue;
    out.push({
      itemId: it.itemId, productId: it.productId, product: it.product, unit: it.unit, category: it.category, until: first.expiry, daysAvail: first.daysAvail,
      riskUnits: Math.round(riskUnits * 10) / 10, todayUnits, onHandUnits: it.layers.reduce((a, l) => a + l.qtyMilli, 0) / 1000,
      unitBonusKop: bonus, unitCostKop: it.costKop, priceKop: it.priceKop, velocityPerDay: Math.round(it.velocityPerDay * 100) / 100, expiredUnits,
    });
  }
  return out.sort((a, b) => a.until.localeCompare(b.until) || b.todayUnits * b.unitCostKop - a.todayUnits * a.unitCostKop || a.product.localeCompare(b.product, "ru"));
}

// ───────────── Деление между кассирами ─────────────

/** Поровну между кассирами смены, остаток — первым; уже проданное не отбираем (цель не меньше сделанного). */
export function allocateUnits(total: number, cashiers: { id: string; sold?: number }[]): Map<string, number> {
  const out = new Map<string, number>();
  const n = cashiers.length;
  if (!n || total <= 0) return out;
  const base = Math.floor(total / n), rest = total % n;
  cashiers.forEach((c, i) => {
    const share = base + (i < rest ? 1 : 0);
    const v = Math.max(share, Math.floor(c.sold ?? 0));
    if (v > 0) out.set(c.id, v);
  });
  return out;
}

const unitWord = (u: string) => (u.length <= 3 && !u.endsWith(".") ? `${u}.` : u);

/** Цель кассира «продайте до срока» по товару: что, сколько, до какого числа и сколько заработает за штуку. */
export function expiryGoalDraft(it: ExpiryPlanItem, units: number): GoalDraft {
  const title = `Продайте сегодня ${units} ${unitWord(it.unit)} «${it.product}» — срок до ${ruDate(it.until)}, +${rub(it.unitBonusKop)} за штуку`;
  const left = it.daysAvail - 1;
  const when = left <= 0 ? "срок истекает сегодня" : left === 1 ? "срок истекает завтра" : `до конца срока ${left} ${left < 5 ? "дня" : "дней"}`;
  const reason = `Почему эта задача: на точке ${Math.round(it.onHandUnits * 10) / 10} ${unitWord(it.unit)}, ${when}; по обычным продажам (~${it.velocityPerDay.toLocaleString("ru-RU")} в день) не разойдётся около ${Math.ceil(it.riskUnits - 1e-9)} ${unitWord(it.unit)}, это ~${rub(Math.round(it.riskUnits * it.unitCostKop))} в списание. Бонус за штуку берётся из того, что иначе ушло бы в списание.`;
  return {
    kind: "EXPIRY_SELL", title, rewardKop: units * it.unitBonusKop, reason, dedupeKey: `exp:${it.itemId}`,
    params: { window: null, product: it.product, target: units, itemId: it.itemId, until: it.until, unitBonusKop: it.unitBonusKop, unitCostKop: it.unitCostKop },
  };
}

// ───────────── Лимиты целей на смену ─────────────

export interface ComposeInput {
  expiry: GoalDraft[];
  weak: GoalDraft | null;
  generic: GoalDraft[];
  /** Максимум целей на кассира за смену (не больше 3). */
  total: number;
  /** Сколько целей по срокам годности можно взять, если есть слабое место (одно место ему остаётся). */
  expiryCap: number;
  /** Бюджет бонусов на эти цели (null — без ограничения) и минимальная награда. */
  budgetKop: number | null;
  minBonusKop: number;
  /** Какие виды целей включены. */
  allow: { expiry: boolean; weak: boolean; generic: boolean };
}

/**
 * Итоговый набор целей: сначала сроки годности, потом слабое место, потом обычные цели; всего не больше лимита и не дороже бюджета.
 * Бюджет делит жадно по порядку: награду урезаем, пока она не ниже минимума, иначе цель убираем.
 */
export function composeGoals(i: ComposeInput): GoalDraft[] {
  const total = Math.max(0, Math.min(3, i.total));
  const weak = i.allow.weak ? i.weak : null;
  const expiryRoom = Math.min(i.expiryCap, weak ? Math.max(0, total - 1) : total);
  const picked: GoalDraft[] = [
    ...(i.allow.expiry ? i.expiry.slice(0, expiryRoom) : []).map(cloneDraft),
  ];
  if (weak && picked.length < total) picked.push(cloneDraft(weak));
  if (i.allow.generic) for (const g of i.generic) if (picked.length < total) picked.push(cloneDraft(g));
  if (i.budgetKop == null) return picked;
  const out: GoalDraft[] = [];
  let left = i.budgetKop;
  for (const g of picked) {
    if (g.rewardKop <= left) { out.push(g); left -= g.rewardKop; continue; }
    if (g.kind === "EXPIRY_SELL") {
      const units = g.params.target;
      const perUnit = Math.floor(left / Math.max(1, units) / 100) * 100;
      if (perUnit >= Math.min(g.params.unitBonusKop ?? 0, 500) && perUnit > 0) {
        g.params.unitBonusKop = perUnit; g.rewardKop = perUnit * units; out.push(g); left -= g.rewardKop;
      }
      continue;
    }
    if (left >= i.minBonusKop) { g.rewardKop = Math.max(i.minBonusKop, Math.floor(left / 1000) * 1000); out.push(g); left -= g.rewardKop; }
  }
  return out;
}

const cloneDraft = (g: GoalDraft): GoalDraft => ({ ...g, params: { ...g.params } });

// ───────────── Уценка и отчёт ─────────────

export interface MarkdownSuggestion {
  itemId: string; product: string; unit: string; units: number; until: string; daysLeft: number; discountPct: number;
  priceKop: number | null; newPriceKop: number | null; costKop: number; recoverKop: number; lossKop: number;
}

/** Предложение уценки: срок кончается сегодня или завтра, а штуки всё ещё не расходятся. Скидка 30% за день до срока, 50% в последний день. */
export function markdownSuggestions(items: ExpiryItem[], o: PlanOptions): MarkdownSuggestion[] {
  const out: MarkdownSuggestion[] = [];
  for (const it of items) {
    const { batches } = riskOf(it.layers, it.velocityPerDay, o.today, horizonFor(it.category, o));
    const near = batches.filter((b) => b.daysAvail <= 2 && b.risk > 0.0001);
    if (!near.length) continue;
    const units = Math.ceil(near.reduce((a, b) => a + b.risk, 0) - 1e-9);
    const daysLeft = near[0].daysAvail - 1;
    const discountPct = daysLeft <= 0 ? 50 : 30;
    const newPrice = it.priceKop == null ? null : Math.round((it.priceKop * (100 - discountPct)) / 100 / 100) * 100;
    out.push({
      itemId: it.itemId, product: it.product, unit: it.unit, units, until: near[0].expiry, daysLeft, discountPct, priceKop: it.priceKop,
      newPriceKop: newPrice, costKop: it.costKop, recoverKop: newPrice == null ? 0 : units * newPrice, lossKop: units * it.costKop,
    });
  }
  return out.sort((a, b) => a.until.localeCompare(b.until) || b.lossKop - a.lossKop);
}

export interface SavedGoal { status: string; sold: number; target: number; unitCostKop: number; unitBonusKop: number; paidKop: number }

/** «Спасено от списания»: проданные до срока штуки (не больше цели), их себестоимость, выплаченные бонусы и итог. */
export function savedSummary(goals: SavedGoal[]): { units: number; costKop: number; bonusesKop: number; netKop: number; goals: number; achieved: number } {
  let units = 0, cost = 0, bonuses = 0, achieved = 0;
  for (const g of goals) {
    const u = Math.max(0, Math.min(g.sold, g.target));
    units += u; cost += u * g.unitCostKop; bonuses += g.paidKop;
    if (g.status === "ACHIEVED") achieved++;
  }
  return { units, costKop: cost, bonusesKop: bonuses, netKop: cost - bonuses, goals: goals.length, achieved };
}

// ───────────── Сверка целей по срокам с тем, что уже выдано ─────────────

const GENERIC_KINDS = ["PRODUCT_QTY", "AVG_CHECK", "RECEIPTS", "CATEGORY_REVENUE"];

export interface LiveGoalRow {
  id: string;
  userId: string;
  kind: string;
  status: string;
  dedupeKey: string | null;
  /** Для целей по срокам — штук; для остальных не используется. */
  target: number;
  unitBonusKop: number;
  rewardKop: number;
  /** Сколько штук этого товара кассир уже продал сегодня (для целей по срокам). */
  sold: number;
}

export interface ExpirySyncInput {
  plan: ExpiryPlanItem[];
  /** Кассиры смены в устойчивом порядке (открывший смену — первым). */
  cashiers: string[];
  /** Сегодняшние цели этих кассиров (без отключённых) и цели по срокам других кассиров точки. */
  goals: LiveGoalRow[];
  /** Сколько штук товара кассир продал сегодня. */
  soldBy: (userId: string, product: string) => number;
  /** Максимум целей на кассира за смену и сколько из них могут занять сроки. */
  cap: number;
  expiryCap: number;
  /** Кому оставляем место под слабое место. */
  reserveWeak: Set<string>;
  /** Незанятый бюджет бонусов (null — без ограничения). */
  budgetLeftKop: number | null;
  minUnitKop: number;
}

export interface ExpirySyncResult {
  create: { userId: string; draft: GoalDraft }[];
  update: { id: string; draft: GoalDraft }[];
  disable: string[];
}

const live = (g: { status: string }) => g.status === "ACTIVE" || g.status === "PROPOSED";

/**
 * Что изменить в целях по срокам годности: выдать цели тем, кто на смене, пересобрать деление, когда кассиров стало больше,
 * освободить место (убрать самую слабую обычную цель), не выйти за лимит целей и бюджет. Выполненные цели не трогаем.
 */
export function planExpirySync(i: ExpirySyncInput): ExpirySyncResult {
  const res: ExpirySyncResult = { create: [], update: [], disable: [] };
  const state = i.goals.map((g) => ({ ...g }));
  let budget = i.budgetLeftKop;
  const spendable = (reward: number) => budget == null || reward <= budget;
  for (const it of i.plan) {
    const key = `exp:${it.itemId}`;
    const existing = state.filter((g) => g.kind === "EXPIRY_SELL" && g.dedupeKey === key && g.status !== "DISABLED");
    const achieved = existing.filter((g) => g.status === "ACHIEVED");
    const teamSold = i.cashiers.reduce((a, u) => a + i.soldBy(u, it.product), 0);
    // Цель дня = что ещё не успеет разойтись + что команда уже продала сегодня: она не растёт и не тает от самих продаж.
    const day = it.todayUnits + Math.floor(teamSold);
    const locked = achieved.reduce((a, g) => a + g.target, 0);
    const pool = Math.max(0, day - locked);
    const takers = i.cashiers.filter((u) => !achieved.some((g) => g.userId === u));
    const alloc = allocateUnits(pool, takers.map((u) => ({ id: u, sold: i.soldBy(u, it.product) })));
    for (const userId of takers) {
      const units = alloc.get(userId) ?? 0;
      if (units <= 0) continue;
      const have = existing.find((g) => g.userId === userId && live(g));
      if (have) {
        if (units === have.target) continue;
        let draft = expiryGoalDraft(it, units);
        const delta = draft.rewardKop - have.rewardKop;
        if (delta > 0 && !spendable(delta)) continue;
        if (budget != null) budget -= delta;
        have.target = units; have.rewardKop = draft.rewardKop;
        draft = { ...draft };
        res.update.push({ id: have.id, draft });
        continue;
      }
      const mine = state.filter((g) => g.userId === userId && g.status !== "DISABLED");
      const expiryNow = mine.filter((g) => g.kind === "EXPIRY_SELL").length;
      const weakKept = mine.some((g) => g.kind === "WEAK_SPOT") || i.reserveWeak.has(userId);
      const expiryCap = Math.min(i.expiryCap, weakKept ? Math.max(0, i.cap - 1) : i.cap);
      if (expiryNow >= expiryCap) continue;
      let displace: LiveGoalRow | null = null;
      if (mine.length >= i.cap) {
        displace = mine.filter((g) => live(g) && GENERIC_KINDS.includes(g.kind)).sort((a, b) => a.rewardKop - b.rewardKop)[0] ?? null;
        if (!displace) continue;
      }
      let draft = expiryGoalDraft(it, units);
      if (!spendable(draft.rewardKop - (displace?.rewardKop ?? 0))) {
        const room = (budget ?? 0) + (displace?.rewardKop ?? 0);
        const per = Math.floor(room / units / 100) * 100;
        if (per < i.minUnitKop) continue;
        draft = expiryGoalDraft({ ...it, unitBonusKop: Math.min(per, it.unitBonusKop) }, units);
      }
      if (displace) { res.disable.push(displace.id); state.splice(state.findIndex((g) => g.id === displace!.id), 1); if (budget != null) budget += displace.rewardKop; }
      if (budget != null) budget -= draft.rewardKop;
      res.create.push({ userId, draft });
      state.push({ id: `new:${userId}:${key}`, userId, kind: "EXPIRY_SELL", status: "ACTIVE", dedupeKey: key, target: units, unitBonusKop: draft.params.unitBonusKop ?? 0, rewardKop: draft.rewardKop, sold: i.soldBy(userId, it.product) });
    }
  }
  return res;
}
