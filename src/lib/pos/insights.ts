/**
 * «Умная касса»: подсказки продавцу на основе правил и статистики прошлых чеков. Без внешнего AI.
 * Функции чистые и изоморфные: статистику считает сервер, подбор по текущему чеку — касса (работает и офлайн).
 */

export interface SaleLite { productIds: string[]; soldAt: Date | string; totalKop: number }
export interface ProductLite { id: string; name: string; groupId: string | null; groupName?: string | null; priceKop: number; isWeighted?: boolean; shelfLifeHours?: number | null }

export interface CoLink { productId: string; count: number; /** Доля чеков с исходным товаром, где был и этот. */ share: number; lift: number }
export type CoStats = Record<string, CoLink[]>;

/**
 * Совместные покупки: для каждого товара — товары, которые чаще всего оказываются с ним в одном чеке.
 * Берём пары, встретившиеся не реже minCount раз и хотя бы в minShare чеков с исходным товаром.
 * Подъём (lift) — во сколько раз чаще случайного — используется для порядка подсказок.
 */
export function coPurchaseStats(sales: SaleLite[], opts: { minCount?: number; top?: number; minShare?: number } = {}): CoStats {
  const minCount = opts.minCount ?? 3, top = opts.top ?? 5, minShare = opts.minShare ?? 0.1;
  const single = new Map<string, number>();
  const pair = new Map<string, number>();
  let n = 0;
  for (const s of sales) {
    const ids = [...new Set(s.productIds)];
    if (!ids.length) continue;
    n++;
    for (const a of ids) single.set(a, (single.get(a) ?? 0) + 1);
    for (let i = 0; i < ids.length; i++) for (let j = 0; j < ids.length; j++) if (i !== j) {
      const k = `${ids[i]}|${ids[j]}`;
      pair.set(k, (pair.get(k) ?? 0) + 1);
    }
  }
  const out: CoStats = {};
  for (const [k, c] of pair) {
    if (c < minCount) continue;
    const [a, b] = k.split("|");
    const sa = single.get(a)!, sb = single.get(b)!;
    const share = c / sa;
    const lift = share / (sb / n);
    if (share < minShare) continue;
    (out[a] ??= []).push({ productId: b, count: c, share: Math.round(share * 1000) / 1000, lift: Math.round(lift * 100) / 100 });
  }
  for (const a of Object.keys(out)) out[a] = out[a].sort((x, y) => y.share - x.share || y.count - x.count).slice(0, top);
  return out;
}

export interface Hint {
  id: string;
  kind: "cross" | "upsell" | "popular" | "push" | "low";
  productId: string | null;
  /** Для «К чеку»: товар из чека, к которому предлагается этот. */
  fromId?: string;
  title: string;
  reason: string;
  /** Предлагаемая скидка, % (для «продать до закрытия»). */
  discountPercent?: number;
}

/** Что предложить к текущему чеку: совместные покупки, затем правила по группам («к выпечке — напиток»). */
export function crossSell(cartIds: string[], stats: CoStats, products: ProductLite[], limit = 3): Hint[] {
  const inCart = new Set(cartIds);
  const byId = new Map(products.map((p) => [p.id, p]));
  const score = new Map<string, { s: number; from: string; share: number }>();
  for (const a of inCart) {
    for (const l of stats[a] ?? []) {
      if (inCart.has(l.productId) || !byId.has(l.productId)) continue;
      const cur = score.get(l.productId);
      const s = l.share * Math.min(l.lift, 3);
      if (!cur) score.set(l.productId, { s, from: a, share: l.share });
      else {
        cur.s += s;
        if (l.share > cur.share) { cur.from = a; cur.share = l.share; }
      }
    }
  }
  const hints: Hint[] = [...score.entries()].sort((x, y) => y[1].s - x[1].s).slice(0, limit).map(([id, v]) => ({
    id: `cross:${id}`, kind: "cross", productId: id, fromId: v.from, title: byId.get(id)!.name,
    reason: `К «${byId.get(v.from)?.name}» берут в ${Math.round(v.share * 100)}% чеков`,
  }));
  if (hints.length < limit) {
    const groups = new Set(cartIds.map((id) => byId.get(id)?.groupName?.toLowerCase() ?? ""));
    const hasDrink = [...groups].some((g) => /напит|кофе|чай/.test(g));
    const hasFood = [...groups].some((g) => g && !/напит|кофе|чай/.test(g));
    if (hasFood && !hasDrink) {
      const drink = products.find((p) => /напит|кофе|чай/i.test(p.groupName ?? "") && !inCart.has(p.id) && !hints.some((h) => h.productId === p.id));
      if (drink) hints.push({ id: `cross:${drink.id}`, kind: "cross", productId: drink.id, title: drink.name, reason: "Предложите напиток к выпечке" });
    }
  }
  return hints.slice(0, limit);
}

const VOL = /(\d+(?:[.,]\d+)?)\s*(мл|л|г|кг|см)(?![а-яёa-z])/i;

/** Апсейл: тот же товар в большем объёме/размере (по названию: «Капучино 300 мл» → «Капучино 400 мл»). */
export function upsell(cartIds: string[], products: ProductLite[]): Hint[] {
  const inCart = new Set(cartIds);
  const out: Hint[] = [];
  for (const id of inCart) {
    const p = products.find((x) => x.id === id);
    const m = p?.name.match(VOL);
    if (!p || !m) continue;
    const base = p.name.replace(VOL, "").trim().toLowerCase();
    const size = Number(m[1].replace(",", "."));
    const bigger = products
      .filter((x) => x.id !== p.id && !inCart.has(x.id))
      .map((x) => ({ x, m: x.name.match(VOL) }))
      .filter(({ x, m: mm }) => mm && mm[2].toLowerCase() === m[2].toLowerCase() && x.name.replace(VOL, "").trim().toLowerCase() === base && Number(mm[1].replace(",", ".")) > size)
      .sort((a, b) => Number(a.m![1].replace(",", ".")) - Number(b.m![1].replace(",", ".")))[0];
    if (bigger) {
      const diff = bigger.x.priceKop - p.priceKop;
      out.push({ id: `upsell:${bigger.x.id}`, kind: "upsell", productId: bigger.x.id, title: bigger.x.name, reason: `Больше всего на ${Math.round(diff / 100)} ₽ — предложите вместо «${p.name}»` });
    }
  }
  return out;
}

const mskHour = (d: Date) => (d.getUTCHours() + 3) % 24;
const mskDow = (d: Date) => new Date(d.getTime() + 3 * 3600_000).getUTCDay();
const isWeekend = (dow: number) => dow === 0 || dow === 6;

/** Популярное сейчас: продажи в этот же час (±1) в такие же дни (будни/выходные). */
export function popularNow(sales: SaleLite[], now: Date, products: ProductLite[], limit = 4): Hint[] {
  const h = mskHour(now), we = isWeekend(mskDow(now));
  const cnt = new Map<string, number>();
  let receipts = 0;
  for (const s of sales) {
    const d = new Date(s.soldAt);
    const sh = mskHour(d);
    if (Math.abs(sh - h) > 1 || isWeekend(mskDow(d)) !== we) continue;
    receipts++;
    for (const id of new Set(s.productIds)) cnt.set(id, (cnt.get(id) ?? 0) + 1);
  }
  const byId = new Map(products.map((p) => [p.id, p]));
  return [...cnt.entries()].filter(([id]) => byId.has(id)).sort((a, b) => b[1] - a[1]).slice(0, limit).map(([id, c]) => ({
    id: `popular:${id}`, kind: "popular", productId: id, title: byId.get(id)!.name,
    reason: `В ${String(h).padStart(2, "0")}:00 ${we ? "по выходным" : "по будням"} — в ${Math.round((c / Math.max(receipts, 1)) * 100)}% чеков`,
  }));
}

export interface StockLite { productId: string; onHandMilli: number }

/** Средние продажи товара (в тысячных) за оставшиеся часы дня — по истории тех же часов. */
export function expectedRestOfDay(sales: { productId: string; qtyMilli: number; soldAt: Date | string }[], now: Date, closeHour: number, days: number): Map<string, number> {
  const h = mskHour(now);
  const m = new Map<string, number>();
  for (const s of sales) {
    const sh = mskHour(new Date(s.soldAt));
    if (sh >= h && sh < closeHour) m.set(s.productId, (m.get(s.productId) ?? 0) + s.qtyMilli);
  }
  for (const [k, v] of m) m.set(k, Math.round(v / Math.max(days, 1)));
  return m;
}

/**
 * Продать до закрытия: свежая выпечка (срок годности ≤ 48 ч), остаток которой больше ожидаемых продаж до закрытия.
 * Подсказка появляется за hoursBefore часов до закрытия; скидка растёт с излишком (10–30%).
 */
export function pushBeforeClose(stock: StockLite[], expected: Map<string, number>, products: ProductLite[], now: Date, closeHour: number, hoursBefore = 3): Hint[] {
  const left = closeHour - mskHour(now);
  if (left > hoursBefore || left <= 0) return [];
  const byId = new Map(products.map((p) => [p.id, p]));
  const out: (Hint & { surplus: number })[] = [];
  for (const s of stock) {
    const p = byId.get(s.productId);
    if (!p || (p.shelfLifeHours ?? 999) > 48 || s.onHandMilli <= 0) continue;
    const surplus = s.onHandMilli - (expected.get(s.productId) ?? 0);
    if (surplus < (p.isWeighted ? 500 : 2000)) continue;
    const ratio = surplus / Math.max(s.onHandMilli, 1);
    const discountPercent = ratio > 0.7 ? 30 : ratio > 0.4 ? 20 : 10;
    const qty = p.isWeighted ? `${(surplus / 1000).toFixed(1)} кг` : `${Math.round(surplus / 1000)} шт`;
    out.push({ id: `push:${p.id}`, kind: "push", productId: p.id, title: p.name, reason: `До закрытия ${left} ч, лишнего ≈ ${qty} — предложите, можно вечернюю скидку ${discountPercent}%`, discountPercent, surplus });
  }
  return out.sort((a, b) => b.surplus - a.surplus).slice(0, 4).map((h) => ({ id: h.id, kind: h.kind, productId: h.productId, title: h.title, reason: h.reason, discountPercent: h.discountPercent }));
}

/** Заканчивается на витрине: остатка хватит меньше чем на lowHours часов продаж (или меньше 3 шт). */
export function lowStock(stock: StockLite[], avgPerHourMilli: Map<string, number>, products: ProductLite[], lowHours = 2): Hint[] {
  const byId = new Map(products.map((p) => [p.id, p]));
  const out: Hint[] = [];
  for (const s of stock) {
    const p = byId.get(s.productId);
    if (!p) continue;
    const rate = avgPerHourMilli.get(s.productId) ?? 0;
    const low = s.onHandMilli <= 0 || (rate > 0 && s.onHandMilli < rate * lowHours) || (!p.isWeighted && rate > 0 && s.onHandMilli <= 3000);
    if (!low) continue;
    out.push({
      id: `low:${p.id}`, kind: "low", productId: null, title: p.name,
      reason: s.onHandMilli <= 0
        ? "Закончился по учёту — уточните у пекаря или уберите с витрины"
        : `Осталось ${p.isWeighted ? `${(s.onHandMilli / 1000).toFixed(1)} кг` : `${Math.round(s.onHandMilli / 1000)} шт`}${rate > 0 && s.onHandMilli < rate * lowHours ? ` — хватит меньше чем на ${lowHours} ч` : ""}, предупредите пекаря`,
    });
  }
  return out.slice(0, 5);
}

/** План на день: заданный или среднее по тем же дням недели за прошлые недели +5%. */
export function dailyTarget(history: { date: string; totalKop: number }[], today: string, manualKop: number): number {
  if (manualKop > 0) return manualKop;
  const dow = new Date(`${today}T12:00:00Z`).getUTCDay();
  const same = history.filter((d) => d.date !== today && new Date(`${d.date}T12:00:00Z`).getUTCDay() === dow && d.totalKop > 0);
  if (!same.length) return 0;
  return Math.round((same.reduce((a, d) => a + d.totalKop, 0) / same.length) * 1.05 / 100) * 100;
}
