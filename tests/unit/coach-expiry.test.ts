import { describe, expect, it } from "vitest";
import { uniqueLiveGoals, type GoalDraft } from "@/lib/calc/earnings";
import {
  allocateUnits, composeGoals, deriveLayers, expiryGoalDraft, fefoAllocate, markdownSuggestions, planExpiry, planExpirySync, riskOf, ruDate, savedSummary, unitBonus,
  type BatchMovement, type ExpiryItem, type ExpiryPlanItem, type LiveGoalRow, type PlanOptions,
} from "@/lib/calc/expiry";

const W = "w1";
const mv = (type: BatchMovement["type"], qty: number, expiryDate: string | null = null, batchCode: string | null = null): BatchMovement => ({ type, warehouseId: W, toWarehouseId: null, qtyMilli: qty * 1000, expiryDate, batchCode });
const opts: PlanOptions = { today: "2026-11-28", horizonDays: 5, shareBp: 2500, minUnitKop: 500, maxUnitKop: 10_000 };
const item = (o: Partial<ExpiryItem> = {}): ExpiryItem => ({
  itemId: "i1", name: "Колбаса", unit: "уп", product: "Колбаса докторская", category: "Мясо", costKop: 18_000, priceKop: 29_900, velocityPerDay: 1,
  layers: [{ expiry: "2026-12-03", batch: "A", qtyMilli: 12_000 }], ...o,
});

describe("партии и FEFO", () => {
  it("партии со сроком из приходов; расход забирает ранние сроки первыми", () => {
    const { layers, onHandMilli } = deriveLayers([mv("RECEIPT", 10, "2026-12-10", "late"), mv("RECEIPT", 6, "2026-12-01", "early"), mv("SALE_CONSUMPTION", -4)].map((m) => (m.qtyMilli < 0 ? { ...m, type: "WRITE_OFF" as const, qtyMilli: -m.qtyMilli } : m)), W);
    expect(onHandMilli).toBe(12_000);
    expect(layers.find((l) => l.batch === "early")!.qtyMilli).toBe(2_000);
    expect(layers.find((l) => l.batch === "late")!.qtyMilli).toBe(10_000);
  });

  it("расход больше ранней партии переходит на следующую", () => {
    const { layers } = deriveLayers([mv("RECEIPT", 5, "2026-12-01", "a"), mv("RECEIPT", 5, "2026-12-05", "b"), mv("WRITE_OFF", 7)], W);
    expect(layers).toEqual([{ expiry: "2026-12-05", batch: "b", qtyMilli: 3_000 }]);
  });

  it("остаток без срока уходит последним", () => {
    const { layers } = deriveLayers([mv("RECEIPT", 4), mv("RECEIPT", 4, "2026-12-01", "a"), mv("WRITE_OFF", 3)], W);
    expect(layers.find((l) => l.expiry === "2026-12-01")!.qtyMilli).toBe(1_000);
    expect(layers.find((l) => l.expiry === null)!.qtyMilli).toBe(4_000);
  });

  it("fefoAllocate делит расход по партиям от раннего срока, излишек — без партии", () => {
    const layers = [{ expiry: "2026-12-05", batch: "b", qtyMilli: 5_000 }, { expiry: "2026-12-01", batch: "a", qtyMilli: 2_000 }, { expiry: null, batch: null, qtyMilli: 1_000 }];
    expect(fefoAllocate(layers, 4_000)).toEqual([{ batch: "a", expiry: "2026-12-01", qtyMilli: 2_000 }, { batch: "b", expiry: "2026-12-05", qtyMilli: 2_000 }]);
    const all = fefoAllocate(layers, 9_000);
    expect(all.at(-1)).toEqual({ batch: null, expiry: null, qtyMilli: 1_000 });
    expect(all.reduce((a, x) => a + x.qtyMilli, 0)).toBe(9_000);
  });
});

describe("что не успеет разойтись", () => {
  it("риск = остаток − продажи до срока (включая день срока)", () => {
    // 12 уп, срок через 5 дней (6 дней продаж по 1/день) → 6 не успеют
    const r = riskOf(item().layers, 1, "2026-11-28", 5);
    expect(r.batches[0].daysAvail).toBe(6);
    expect(r.batches[0].risk).toBeCloseTo(6, 5);
  });

  it("быстро продающийся товар в цели не попадает", () => {
    expect(planExpiry([item({ velocityPerDay: 3 })], opts)).toEqual([]);
  });

  it("за горизонтом срока цели нет; просроченное в расчёт не входит", () => {
    expect(planExpiry([item({ layers: [{ expiry: "2026-12-20", batch: "A", qtyMilli: 50_000 }] })], opts)).toEqual([]);
    const p = planExpiry([item({ layers: [{ expiry: "2026-11-20", batch: "x", qtyMilli: 9_000 }, { expiry: "2026-12-01", batch: "y", qtyMilli: 6_000 }] })], opts);
    expect(p).toHaveLength(1);
    expect(p[0].until).toBe("2026-12-01");
    expect(p[0].expiredUnits).toBe(9);
  });

  it("горизонт по категории переопределяет общий", () => {
    const far = item({ category: "Рыба", layers: [{ expiry: "2026-12-12", batch: "A", qtyMilli: 20_000 }] });
    expect(planExpiry([far], opts)).toEqual([]);
    expect(planExpiry([far], { ...opts, categoryDays: { Рыба: 20 } })).toHaveLength(1);
    const short = item({ category: "Рыба" });
    expect(planExpiry([short], { ...opts, categoryDays: { Рыба: 1 } })).toEqual([]);
  });

  it("порядок: ближайший срок первым, цель на сегодня — доля риска, не весь остаток", () => {
    const a = item({ itemId: "a", product: "Сыр", layers: [{ expiry: "2026-12-02", batch: "A", qtyMilli: 10_000 }] });
    const b = item({ itemId: "b", product: "Орехи", layers: [{ expiry: "2026-12-01", batch: "B", qtyMilli: 10_000 }] });
    const p = planExpiry([a, b], opts);
    expect(p.map((x) => x.itemId)).toEqual(["b", "a"]);
    expect(p[0].todayUnits).toBeGreaterThan(0);
    expect(p[0].todayUnits).toBeLessThanOrEqual(Math.ceil(p[0].riskUnits));
  });

  it("бонус за штуку: доля себестоимости в границах, кратно 5 ₽, не больше 60% себестоимости", () => {
    expect(unitBonus(18_000, 2500, 500, 10_000)).toBe(4_500);
    expect(unitBonus(1_000, 2500, 500, 10_000)).toBe(500);
    expect(unitBonus(400_000, 2500, 500, 10_000)).toBe(10_000);
    expect(unitBonus(600, 2500, 500, 10_000)).toBe(0);
    expect(unitBonus(0, 2500, 500, 10_000)).toBe(0);
  });

  it("цель по сроку: текст с числом штук, сроком и бонусом; ключ для дедупликации", () => {
    const [p] = planExpiry([item()], opts);
    const d = expiryGoalDraft(p, 5);
    expect(d.title).toContain("Продайте сегодня 5 уп.");
    expect(d.title).toContain("до 3 декабря");
    expect(d.title).toContain("за штуку");
    expect(d.rewardKop).toBe(5 * p.unitBonusKop);
    expect(d.dedupeKey).toBe("exp:i1");
    expect(ruDate("2026-12-03")).toBe("3 декабря");
  });
});

describe("деление между кассирами", () => {
  it("поровну, остаток — первым; проданное не отбираем", () => {
    expect([...allocateUnits(7, [{ id: "a" }, { id: "b" }, { id: "c" }])]).toEqual([["a", 3], ["b", 2], ["c", 2]]);
    expect(allocateUnits(4, [{ id: "a", sold: 3 }, { id: "b" }]).get("a")).toBe(3);
    expect(allocateUnits(0, [{ id: "a" }]).size).toBe(0);
  });
});

const plan = (o: Partial<ExpiryPlanItem> = {}): ExpiryPlanItem => ({
  itemId: "i1", product: "Колбаса докторская", unit: "уп", category: null, until: "2026-12-03", daysAvail: 6, riskUnits: 6, todayUnits: 4, onHandUnits: 12,
  unitBonusKop: 2_500, unitCostKop: 10_000, priceKop: 20_000, velocityPerDay: 1, expiredUnits: 0, ...o,
});
const syncBase = { cashiers: ["a"], goals: [] as LiveGoalRow[], soldBy: () => 0, cap: 3, expiryCap: 2, reserveWeak: new Set<string>(), budgetLeftKop: null, minUnitKop: 500 };
const live = (o: Partial<LiveGoalRow>): LiveGoalRow => ({ id: "g", userId: "a", kind: "PRODUCT_QTY", status: "ACTIVE", dedupeKey: null, target: 0, unitBonusKop: 0, rewardKop: 5_000, sold: 0, ...o });

describe("выдача целей по срокам", () => {
  it("кассиру на смене выдаётся цель, повторный вызов ничего не создаёт (дедупликация)", () => {
    const r1 = planExpirySync({ ...syncBase, plan: [plan()] });
    expect(r1.create).toHaveLength(1);
    expect(r1.create[0].draft.params.target).toBe(4);
    const existing = live({ id: "e1", kind: "EXPIRY_SELL", dedupeKey: "exp:i1", target: 4, unitBonusKop: 2_500, rewardKop: 10_000 });
    const r2 = planExpirySync({ ...syncBase, plan: [plan()], goals: [existing] });
    expect(r2.create).toEqual([]);
    expect(r2.update).toEqual([]);
  });

  it("при втором кассире общий объём делится, а не удваивается", () => {
    const existing = live({ id: "e1", kind: "EXPIRY_SELL", dedupeKey: "exp:i1", target: 4, unitBonusKop: 2_500, rewardKop: 10_000 });
    const r = planExpirySync({ ...syncBase, cashiers: ["a", "b"], plan: [plan()], goals: [existing] });
    expect(r.update).toHaveLength(1);
    expect(r.update[0].draft.params.target).toBe(2);
    expect(r.create).toHaveLength(1);
    expect(r.create[0].userId).toBe("b");
    expect(r.create[0].draft.params.target).toBe(2);
  });

  it("лимит целей: при полной смене вытесняется самая дешёвая обычная цель; сроки идут первыми", () => {
    const goals = [live({ id: "g1", rewardKop: 10_000 }), live({ id: "g2", rewardKop: 5_000, kind: "AVG_CHECK" }), live({ id: "g3", rewardKop: 8_000, kind: "RECEIPTS" })];
    const r = planExpirySync({ ...syncBase, plan: [plan()], goals });
    expect(r.disable).toEqual(["g2"]);
    expect(r.create).toHaveLength(1);
  });

  it("слабое место сохраняет за собой место: сроков не больше cap−1", () => {
    const goals = [live({ id: "w", kind: "WEAK_SPOT", rewardKop: 10_000 })];
    const r = planExpirySync({ ...syncBase, cap: 2, expiryCap: 2, plan: [plan({ itemId: "x", product: "Сыр" }), plan({ itemId: "y", product: "Орехи" })], goals });
    expect(r.create).toHaveLength(1);
  });

  it("бюджет: награда урезается до остатка бюджета, при нехватке цель не выдаётся", () => {
    const r = planExpirySync({ ...syncBase, plan: [plan()], budgetLeftKop: 6_000 });
    expect(r.create[0].draft.rewardKop).toBeLessThanOrEqual(6_000);
    expect(r.create[0].draft.params.unitBonusKop).toBeGreaterThanOrEqual(500);
    expect(planExpirySync({ ...syncBase, plan: [plan()], budgetLeftKop: 300 }).create).toEqual([]);
  });

  it("цель дня не растёт от продаж и от чужих устаревших целей", () => {
    const mine = live({ id: "e1", kind: "EXPIRY_SELL", dedupeKey: "exp:i1", target: 4, unitBonusKop: 2_500, rewardKop: 10_000, sold: 2 });
    const stale = live({ id: "e2", userId: "z", kind: "EXPIRY_SELL", dedupeKey: "exp:i1", target: 3, unitBonusKop: 2_500, rewardKop: 7_500 });
    // два штуки уже продано, осталось на 2 меньше риска: сумма дня прежняя — 4
    const r = planExpirySync({ ...syncBase, plan: [plan({ todayUnits: 2 })], goals: [mine, stale], soldBy: () => 2 });
    expect(r.update).toEqual([]);
    expect(r.create).toEqual([]);
    // а когда продано больше плана, цель растёт ровно на проданное сверх
    const more = planExpirySync({ ...syncBase, plan: [plan({ todayUnits: 2 })], goals: [mine], soldBy: () => 3 });
    expect(more.update[0].draft.params.target).toBe(5);
  });

  it("выполненная цель не пересобирается", () => {
    const done = live({ id: "e1", kind: "EXPIRY_SELL", dedupeKey: "exp:i1", target: 4, status: "ACHIEVED", unitBonusKop: 2_500, rewardKop: 10_000 });
    const r = planExpirySync({ ...syncBase, plan: [plan()], goals: [done] });
    expect(r.create).toEqual([]);
    expect(r.update).toEqual([]);
    expect(r.disable).toEqual([]);
  });
});

const draft = (kind: GoalDraft["kind"], reward: number, extra: Partial<GoalDraft["params"]> = {}): GoalDraft => ({ kind, title: kind, rewardKop: reward, reason: "", params: { window: null, target: 4, unitBonusKop: 2_500, ...extra } as never });
const allow = { expiry: true, weak: true, generic: true };

describe("лимиты и бюджет набора целей", () => {
  const base = { expiry: [draft("EXPIRY_SELL", 10_000), draft("EXPIRY_SELL", 9_000), draft("EXPIRY_SELL", 8_000)], weak: draft("WEAK_SPOT", 15_000), generic: [draft("PRODUCT_QTY", 5_000), draft("AVG_CHECK", 5_000)], total: 3, expiryCap: 2, budgetKop: null, minBonusKop: 3_000, allow };

  it("всего не больше трёх, сроки первыми, одно место остаётся слабому месту", () => {
    const g = composeGoals(base);
    expect(g.map((x) => x.kind)).toEqual(["EXPIRY_SELL", "EXPIRY_SELL", "WEAK_SPOT"]);
  });

  it("без слабого места сроки могут занять до своего лимита, остальное — обычные цели", () => {
    const g = composeGoals({ ...base, weak: null });
    expect(g.map((x) => x.kind)).toEqual(["EXPIRY_SELL", "EXPIRY_SELL", "PRODUCT_QTY"]);
  });

  it("лимит из настроек: при одной цели и слабом месте остаётся слабое место, иначе срок", () => {
    expect(composeGoals({ ...base, total: 1 }).map((x) => x.kind)).toEqual(["WEAK_SPOT"]);
    expect(composeGoals({ ...base, total: 1, weak: null }).map((x) => x.kind)).toEqual(["EXPIRY_SELL"]);
  });

  it("менеджер может отключить виды целей", () => {
    expect(composeGoals({ ...base, allow: { expiry: false, weak: true, generic: true } }).map((x) => x.kind)).toEqual(["WEAK_SPOT", "PRODUCT_QTY", "AVG_CHECK"]);
    expect(composeGoals({ ...base, allow: { expiry: true, weak: false, generic: false } }).map((x) => x.kind)).toEqual(["EXPIRY_SELL", "EXPIRY_SELL"]);
    expect(composeGoals({ ...base, allow: { expiry: false, weak: false, generic: false } })).toEqual([]);
  });

  it("бюджет: сумма наград не выше бюджета, цели сверх бюджета отбрасываются", () => {
    const g = composeGoals({ ...base, budgetKop: 20_000 });
    expect(g.reduce((a, x) => a + x.rewardKop, 0)).toBeLessThanOrEqual(20_000);
    expect(g[0].kind).toBe("EXPIRY_SELL");
    expect(composeGoals({ ...base, budgetKop: 0 })).toEqual([]);
  });

  it("исходные черновики не мутируются", () => {
    const src = { ...base, budgetKop: 7_000 };
    const before = JSON.stringify(src.expiry);
    composeGoals(src);
    expect(JSON.stringify(src.expiry)).toBe(before);
  });
});

describe("уценка и отчёт «Спасено от списания»", () => {
  it("уценка предлагается в последние два дня для того, что не расходится", () => {
    const near = item({ layers: [{ expiry: "2026-11-29", batch: "A", qtyMilli: 8_000 }], velocityPerDay: 1 });
    const [m] = markdownSuggestions([near], opts);
    expect(m.discountPct).toBe(30);
    expect(m.newPriceKop).toBe(20_900);
    expect(m.units).toBe(6);
    expect(m.lossKop).toBe(6 * 18_000);
    const today = item({ layers: [{ expiry: "2026-11-28", batch: "A", qtyMilli: 8_000 }] });
    expect(markdownSuggestions([today], opts)[0].discountPct).toBe(50);
    expect(markdownSuggestions([item()], opts)).toEqual([]);
  });

  it("итоги: проданные штуки не больше цели, себестоимость, бонусы и чистый результат", () => {
    const s = savedSummary([
      { status: "ACHIEVED", sold: 6, target: 5, unitCostKop: 10_000, unitBonusKop: 2_500, paidKop: 12_500 },
      { status: "MISSED", sold: 2, target: 4, unitCostKop: 10_000, unitBonusKop: 2_500, paidKop: 5_000 },
    ]);
    expect(s.units).toBe(7);
    expect(s.costKop).toBe(70_000);
    expect(s.bonusesKop).toBe(17_500);
    expect(s.netKop).toBe(52_500);
    expect(s.goals).toBe(2);
    expect(s.achieved).toBe(1);
  });
});

describe("уникальность живых целей", () => {
  it("цели по срокам на разные товары не схлопываются, на один товар — остаётся одна", () => {
    const g = (id: string, dedupeKey: string | null, kind = "EXPIRY_SELL") => ({ id, kind, status: "ACTIVE", dedupeKey, userId: "u", date: "2026-11-28", createdAt: `2026-11-28T08:0${id}:00Z` });
    expect(uniqueLiveGoals([g("1", "exp:a"), g("2", "exp:b")]).map((x) => x.id)).toEqual(["1", "2"]);
    expect(uniqueLiveGoals([g("1", "exp:a"), g("2", "exp:a")]).map((x) => x.id)).toEqual(["1"]);
    expect(uniqueLiveGoals([g("1", null, "AVG_CHECK"), g("2", null, "AVG_CHECK")]).map((x) => x.id)).toEqual(["1"]);
  });
});
