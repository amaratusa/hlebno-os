/** Аналитика продаж (ТЗ §9): агрегаты, средний чек, ABC/XYZ. */

export interface SaleLite {
  outletId: string;
  soldAt: string; // ISO
  totalKop: number;
  discountKop: number;
  paymentMethod: string;
  isReturn: boolean;
  lines: { productId: string | null; name: string; category: string | null; qtyMilli: number; amountKop: number; costKop: number | null }[];
}

const MSK_OFFSET_H = 3;

/** Час и день недели по Москве (0 — понедельник). */
export function mskParts(iso: string): { hour: number; weekday: number; date: string } {
  const d = new Date(new Date(iso).getTime() + MSK_OFFSET_H * 3600_000);
  return { hour: d.getUTCHours(), weekday: (d.getUTCDay() + 6) % 7, date: d.toISOString().slice(0, 10) };
}

export function summarize(sales: SaleLite[]) {
  let revenue = 0, returns = 0, discounts = 0, checks = 0, cost = 0, costKnown = true;
  const byOutlet = new Map<string, number>();
  const byHour = Array.from({ length: 24 }, () => 0);
  const byWeekday = Array.from({ length: 7 }, () => 0);
  const byDay = new Map<string, number>();
  const byPayment = new Map<string, number>();
  const byCategory = new Map<string, number>();
  const byProduct = new Map<string, { name: string; qtyMilli: number; amountKop: number; costKop: number | null }>();
  for (const s of sales) {
    const sign = s.isReturn ? -1 : 1;
    if (s.isReturn) returns += s.totalKop;
    else { revenue += s.totalKop; checks += 1; }
    discounts += s.discountKop;
    const p = mskParts(s.soldAt);
    byOutlet.set(s.outletId, (byOutlet.get(s.outletId) ?? 0) + sign * s.totalKop);
    byHour[p.hour] += sign * s.totalKop;
    byWeekday[p.weekday] += sign * s.totalKop;
    byDay.set(p.date, (byDay.get(p.date) ?? 0) + sign * s.totalKop);
    byPayment.set(s.paymentMethod, (byPayment.get(s.paymentMethod) ?? 0) + sign * s.totalKop);
    for (const l of s.lines) {
      const cat = l.category ?? "Без категории";
      byCategory.set(cat, (byCategory.get(cat) ?? 0) + sign * l.amountKop);
      const key = l.productId ?? `name:${l.name}`;
      const cur = byProduct.get(key) ?? { name: l.name, qtyMilli: 0, amountKop: 0, costKop: 0 };
      cur.qtyMilli += sign * l.qtyMilli;
      cur.amountKop += sign * l.amountKop;
      if (l.costKop === null) { cur.costKop = null; costKnown = false; }
      else if (cur.costKop !== null) cur.costKop += sign * l.costKop;
      if (l.costKop !== null) cost += sign * l.costKop;
      byProduct.set(key, cur);
    }
  }
  const net = revenue - returns;
  return {
    revenueKop: revenue,
    returnsKop: returns,
    netKop: net,
    discountsKop: discounts,
    checks,
    avgCheckKop: checks > 0 ? Math.round(revenue / checks) : null,
    grossProfitKop: costKnown && cost > 0 ? net - cost : null,
    byOutlet: [...byOutlet].map(([id, kop]) => ({ id, kop })),
    byHour,
    byWeekday,
    byDay: [...byDay].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, kop]) => ({ date, kop })),
    byPayment: [...byPayment].map(([method, kop]) => ({ method, kop })),
    byCategory: [...byCategory].map(([name, kop]) => ({ name, kop })).sort((a, b) => b.kop - a.kop),
    byProduct: [...byProduct].map(([key, v]) => ({ key, ...v })).sort((a, b) => b.amountKop - a.amountKop),
  };
}

/** ABC: A — товары, дающие первые 80% выручки, B — следующие 15%, C — остальное. */
export function abc(items: { key: string; amountKop: number }[]): Map<string, "A" | "B" | "C"> {
  const sorted = [...items].filter((i) => i.amountKop > 0).sort((a, b) => b.amountKop - a.amountKop);
  const total = sorted.reduce((s, i) => s + i.amountKop, 0);
  const out = new Map<string, "A" | "B" | "C">();
  let acc = 0;
  for (const i of sorted) {
    const before = acc / total;
    acc += i.amountKop;
    out.set(i.key, before < 0.8 ? "A" : before < 0.95 ? "B" : "C");
  }
  return out;
}

/** XYZ по коэффициенту вариации недельных продаж: X ≤ 10%, Y ≤ 25%, Z — выше. Нужно ≥ 4 периодов. */
export function xyz(series: number[]): "X" | "Y" | "Z" | null {
  if (series.length < 4) return null;
  const mean = series.reduce((s, v) => s + v, 0) / series.length;
  if (mean <= 0) return "Z";
  const sd = Math.sqrt(series.reduce((s, v) => s + (v - mean) ** 2, 0) / series.length);
  const cv = sd / mean;
  return cv <= 0.1 ? "X" : cv <= 0.25 ? "Y" : "Z";
}

/** Минимальный объём данных для ABC/XYZ: 30 чеков и 4 недели. */
export function enoughForAbc(checks: number, days: number) {
  return checks >= 30 && days >= 28;
}
