import { describe, expect, it } from "vitest";
import {
  aggregateReceipts, batchClean, boundReward, buildProfile, capToBudget, computeNorm, deliveryOnTime, forecastMonth, generateGoals, goalProgress,
  achievableTarget, normBonus, quantile, recapText, readableCoachFacts, stocktakeClean, uniqueLiveGoals, weekday, type ShiftData, type ShiftStat,
} from "@/lib/calc/earnings";
import { ROLE_PERMISSIONS, pinSessionPermissions, resolvePermissions } from "@/server/auth/permissions";

const OUT = "o1";
/** Смена: выручка ровно revenue, чеки распределены по окнам; товары — круассаны утром и капучино вечером. */
function shift(userId: string, date: string, revenue: number, opts: { receipts?: number; evening?: number; croissants?: number; drinksShare?: number } = {}): ShiftStat {
  const n = opts.receipts ?? 100;
  const eveShare = opts.evening ?? 0.3;
  const morningR = Math.round(revenue * 0.4), eveningR = Math.round(revenue * eveShare), dayR = revenue - morningR - eveningR;
  const nm = Math.round(n * 0.4), ne = Math.round(n * 0.3), nd = n - nm - ne;
  const drinks = Math.round(revenue * (opts.drinksShare ?? 0.2));
  const data: ShiftData = {
    hours: { "8": { r: morningR, n: nm }, "13": { r: dayR, n: nd }, "18": { r: eveningR, n: ne } },
    categories: { "Выпечка": revenue - drinks, "Напитки": drinks },
    products: {
      "Круассан классический": { q: opts.croissants ?? 10, r: 0, w: { morning: opts.croissants ?? 10 }, c: "Выпечка" },
      "Капучино 300 мл": { q: 8, r: 0, w: { evening: 8 }, c: "Напитки" },
    },
  };
  return { userId, outletId: OUT, date, revenueKop: revenue, receipts: n, data };
}
const days = (from: string, count: number) => Array.from({ length: count }, (_, i) => { const d = new Date(`${from}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + i); return d.toISOString().slice(0, 10); });

describe("личная норма кассира", () => {
  it("по своей истории: медиана смен + наценка, округление до 100 ₽", () => {
    const own = days("2026-10-01", 30).map((d) => shift("anna", d, 5_000_000));
    const n = computeNorm({ own, peers: [], date: "2026-11-02", outletId: OUT, upliftBp: 700, defaultNormKop: 3_500_000 });
    expect(n.coldStart).toBe(false);
    expect(n.normKop).toBe(5_350_000);
    expect(n.normKop % 10_000).toBe(0);
  });

  it("учитывает только смены до даты и поправку на день недели", () => {
    // Субботы втрое… нет: в субботу на 50% больше
    const own = days("2026-09-01", 60).map((d) => shift("anna", d, weekday(d) === 5 ? 7_500_000 : 5_000_000));
    const sat = computeNorm({ own, peers: [], date: "2026-10-31", outletId: OUT, upliftBp: 700, defaultNormKop: 3_500_000 });
    const mon = computeNorm({ own, peers: [], date: "2026-11-02", outletId: OUT, upliftBp: 700, defaultNormKop: 3_500_000 });
    expect(weekday("2026-10-31")).toBe(5);
    expect(sat.normKop).toBeGreaterThan(mon.normKop);
    expect(sat.weekdayFactor).toBeGreaterThan(1.2);
    const future = [...own, shift("anna", "2026-12-01", 99_000_000)];
    expect(computeNorm({ own: future, peers: [], date: "2026-11-02", outletId: OUT, upliftBp: 700, defaultNormKop: 3_500_000 }).normKop).toBe(mon.normKop);
  });

  it("чужие смены не влияют на личную норму опытного кассира", () => {
    const own = days("2026-10-01", 30).map((d) => shift("anna", d, 5_000_000));
    const peers = days("2026-10-01", 30).map((d) => shift("marina", d, 9_000_000));
    const a = computeNorm({ own, peers: [], date: "2026-11-02", outletId: OUT, upliftBp: 700, defaultNormKop: 1 });
    const b = computeNorm({ own, peers, date: "2026-11-02", outletId: OUT, upliftBp: 700, defaultNormKop: 1 });
    expect(b.normKop).toBe(a.normKop);
  });

  it("холодный старт: до 15 смен — общие правила точки, −5%", () => {
    const own = days("2026-11-01", 3).map((d) => shift("new", d, 3_000_000));
    const peers = days("2026-10-01", 30).map((d) => shift("anna", d, 5_000_000));
    const n = computeNorm({ own, peers, date: "2026-11-05", outletId: OUT, upliftBp: 700, defaultNormKop: 3_500_000 });
    expect(n.coldStart).toBe(true);
    expect(n.normKop).toBe(4_750_000);
    const empty = computeNorm({ own: [], peers: [], date: "2026-11-05", outletId: OUT, upliftBp: 700, defaultNormKop: 3_500_000 });
    expect(empty.normKop).toBe(3_330_000);
    expect(empty.explain).toMatch(/по умолчанию/);
  });

  it("норма руководителя важнее расчёта", () => {
    const n = computeNorm({ own: [], peers: [], date: "2026-11-05", outletId: OUT, upliftBp: 700, defaultNormKop: 3_500_000, overrideKop: 6_000_000 });
    expect(n).toMatchObject({ normKop: 6_000_000, overridden: true });
  });
});

describe("бонусы: фиксированные суммы, границы и лимит", () => {
  const rules = { normBonusKop: 40_000, tierPctBp: 2000, tierBonusKop: 20_000 };
  it("норма и ступень +20%", () => {
    expect(normBonus(4_999_999, 5_000_000, rules).total).toBe(0);
    expect(normBonus(5_000_000, 5_000_000, rules)).toMatchObject({ total: 40_000, level: 1 });
    expect(normBonus(6_000_000, 5_000_000, rules)).toMatchObject({ total: 60_000, level: 2 });
    // Не процент от выручки: сумма одинакова при любой выручке выше ступени
    expect(normBonus(60_000_000, 5_000_000, rules).total).toBe(60_000);
  });
  it("границы руководителя и кратность 10 ₽", () => {
    expect(boundReward(1_000, 5_000, 100_000)).toBe(5_000);
    expect(boundReward(500_000, 5_000, 100_000)).toBe(100_000);
    expect(boundReward(15_400, 5_000, 100_000)).toBe(15_000);
  });
  it("лимит бюджета урезает последнюю сумму", () => {
    expect(capToBudget(40_000, 100_000, 50_000)).toEqual({ amount: 40_000, capped: false });
    expect(capToBudget(40_000, 100_000, 80_000)).toEqual({ amount: 20_000, capped: true });
    expect(capToBudget(40_000, 100_000, 120_000)).toEqual({ amount: 0, capped: true });
  });
});

describe("прогноз заработка", () => {
  it("ставка за смену: темп и план смен", () => {
    const f = forecastMonth({ base: { payMode: "SHIFT", baseKop: 280_000 }, shiftsWorked: 10, shiftsPlannedLeft: null, plannedShiftsMonth: 15, dayOfMonth: 20, daysInMonth: 30, bonusesKop: 50_000, goalPotentialPerShiftKop: 40_000, goalHitRate: 0.5, budgetLeftKop: null });
    expect(f.earnedKop).toBe(2_800_000 + 50_000);
    expect(f.shiftsLeft).toBe(5);
    expect(f.forecastKop).toBe(280_000 * 15 + 50_000 + 25_000);
    expect(f.possibleKop).toBe(f.forecastKop + 100_000);
  });
  it("оклад начисляется пропорционально дням, возможное ограничено бюджетом", () => {
    const f = forecastMonth({ base: { payMode: "MONTHLY", baseKop: 6_000_000 }, shiftsWorked: 0, shiftsPlannedLeft: null, plannedShiftsMonth: null, dayOfMonth: 15, daysInMonth: 30, bonusesKop: 0, goalPotentialPerShiftKop: 100_000, goalHitRate: 0, budgetLeftKop: 10_000 });
    expect(f.baseKop).toBe(3_000_000);
    expect(f.forecastKop).toBe(6_000_000);
    expect(f.possibleKop - f.forecastKop).toBeLessThanOrEqual(10_000);
  });
});

describe("коуч: профиль и цели", () => {
  const anna = days("2026-09-01", 40).map((d) => shift("anna", d, 5_000_000, { evening: 0.15, croissants: 12, drinksShare: 0.1 }));
  const marina = days("2026-09-01", 40).map((d) => shift("marina", d, 5_000_000, { evening: 0.4, croissants: 6, drinksShare: 0.3 }));

  it("слабые места — в сравнении с коллегами", () => {
    const p = buildProfile(anna, marina);
    expect(p.coldStart).toBe(false);
    expect(p.weaknesses.join(" ")).toMatch(/вечером/);
    expect(p.weaknesses.join(" ")).toMatch(/Напитки/);
    expect(p.strengths.join(" ")).toMatch(/утром|Выпечка/);
  });

  it("2–3 цели в слабые места, награды в границах и в бюджете смены", () => {
    const p = buildProfile(anna, marina);
    const goals = generateGoals(p, anna, marina, { goalRewardKop: 15_000, minBonusKop: 5_000, maxBonusKop: 100_000, goalsPerShift: 3, shiftBudgetKop: null });
    expect(goals.length).toBeGreaterThanOrEqual(2);
    expect(goals.length).toBeLessThanOrEqual(3);
    expect(goals[0].kind).toBe("AVG_CHECK");
    expect(goals[0].params.window).toBe("evening");
    expect(goals.some((g) => g.kind === "PRODUCT_QTY" && g.params.product === "Капучино 300 мл")).toBe(true);
    for (const g of goals) { expect(g.rewardKop).toBeGreaterThanOrEqual(5_000); expect(g.rewardKop).toBeLessThanOrEqual(100_000); }
    const tight = generateGoals(p, anna, marina, { goalRewardKop: 15_000, minBonusKop: 5_000, maxBonusKop: 100_000, goalsPerShift: 3, shiftBudgetKop: 20_000 });
    expect(tight.reduce((a, g) => a + g.rewardKop, 0)).toBeLessThanOrEqual(20_000);
    // Детерминированность
    expect(generateGoals(p, anna, marina, { goalRewardKop: 15_000, minBonusKop: 5_000, maxBonusKop: 100_000, goalsPerShift: 3, shiftBudgetKop: null })).toEqual(goals);
  });

  it("холодный старт: цели по данным точки", () => {
    const fresh = days("2026-11-01", 2).map((d) => shift("new", d, 3_000_000));
    const p = buildProfile(fresh, [...anna, ...marina]);
    expect(p.coldStart).toBe(true);
    const goals = generateGoals(p, fresh, [...anna, ...marina], { goalRewardKop: 15_000, minBonusKop: 5_000, maxBonusKop: 100_000, goalsPerShift: 2, shiftBudgetKop: null });
    expect(goals).toHaveLength(2);
    expect(goals.every((g) => /точк/.test(g.reason))).toBe(true);
  });

  it("прогресс целей по чекам кассира", () => {
    const at = (h: number) => new Date(`2026-11-27T${String(h - 3).padStart(2, "0")}:15:00Z`);
    const a = aggregateReceipts([
      { soldAt: at(8), totalKop: 30_000, refund: false, lines: [{ name: "Круассан классический", qtyMilli: 2000, amountKop: 30_000, category: "Выпечка" }] },
      { soldAt: at(9), totalKop: 45_000, refund: false, lines: [{ name: "Круассан классический", qtyMilli: 3000, amountKop: 45_000, category: "Выпечка" }] },
      { soldAt: at(18), totalKop: 50_000, refund: false, lines: [{ name: "Капучино 300 мл", qtyMilli: 2000, amountKop: 50_000, category: "Напитки" }] },
      { soldAt: at(9), totalKop: 15_000, refund: true, lines: [{ name: "Круассан классический", qtyMilli: 1000, amountKop: 15_000, category: "Выпечка" }] },
    ]);
    expect(a.revenueKop).toBe(110_000);
    expect(a.receipts).toBe(3);
    expect(goalProgress("PRODUCT_QTY", { window: "morning", product: "Круассан классический", target: 4 }, a)).toMatchObject({ current: 4, done: true });
    expect(goalProgress("RECEIPTS", { target: 5 }, a)).toMatchObject({ current: 3, done: false, pct: 60 });
    const ac = goalProgress("AVG_CHECK", { window: "evening", target: 40_000, minReceipts: 5 }, a);
    expect(ac.current).toBe(50_000);
    expect(ac.done).toBe(false); // мало чеков
    expect(recapText({ revenueKop: 110_000, normKop: 100_000, receipts: 3, avgCheckKop: 36_667, earnedKop: 40_000, goals: [], bestHour: 8, tip: "Так держать." })).toMatch(/норма выполнена/);
  });
});

describe("показатели ролей", () => {
  it("партия, инвентаризация, доставка", () => {
    expect(batchClean({ status: "DONE", plannedQty: 40, actualQty: 40, defectQty: 0 })).toBe(true);
    expect(batchClean({ status: "DONE", plannedQty: 40, actualQty: 38, defectQty: 0 })).toBe(false);
    expect(batchClean({ status: "DONE", plannedQty: 40, actualQty: 41, defectQty: 1 })).toBe(false);
    expect(stocktakeClean([{ expectedMilli: 100_000, actualMilli: 99_500 }])).toBe(true);
    expect(stocktakeClean([{ expectedMilli: 100_000, actualMilli: 95_000 }])).toBe(false);
    const sch = new Date("2026-11-27T10:00:00Z");
    expect(deliveryOnTime({ status: "DELIVERED", scheduledAt: sch, deliveredAt: new Date(sch.getTime() + 10 * 60_000) })).toBe(true);
    expect(deliveryOnTime({ status: "DELIVERED", scheduledAt: sch, deliveredAt: new Date(sch.getTime() + 40 * 60_000) })).toBe(false);
  });
});

describe("права «Мой заработок»", () => {
  it("у собственников нет своего заработка, у сотрудников есть", () => {
    expect(ROLE_PERMISSIONS.OWNER).not.toContain("earnings.own");
    expect(ROLE_PERMISSIONS.CEO).not.toContain("earnings.own");
    expect(ROLE_PERMISSIONS.OWNER).toContain("earnings.manage");
    for (const r of ["ADMIN", "FINANCE_MANAGER", "ACCOUNTANT", "OUTLET_MANAGER", "TECHNOLOGIST", "BAKER", "STOREKEEPER", "SELLER", "COURIER"] as const) expect(ROLE_PERMISSIONS[r]).toContain("earnings.own");
    expect(ROLE_PERMISSIONS.SELLER).not.toContain("earnings.manage");
    expect(ROLE_PERMISSIONS.OUTLET_MANAGER).toContain("earnings.manage");
  });
  it("вход по PIN на кассе сохраняет свой заработок, но не управление", () => {
    const pin = pinSessionPermissions(resolvePermissions("OUTLET_MANAGER", []));
    expect(pin.has("earnings.own")).toBe(true);
    expect(pin.has("earnings.manage")).toBe(false);
  });
});

describe("коуч: достижимость целей", () => {
  it("цель не выше 75-го перцентиля истории, но выше обычного уровня", () => {
    expect(quantile([1, 2, 3, 4, 5], 0.75)).toBe(4);
    const hist = [120, 125, 130, 132, 134, 136, 136, 138, 140, 142, 150];
    // медиана 136: +5% было бы 143, но 75-й перцентиль истории — 139 → цель 139
    expect(achievableTarget(136, hist, 0.05, 1)).toBe(139);
    // плоская история (p75 = база) — минимальный шаг вверх
    expect(achievableTarget(100, [100, 100, 100], 0.1, 1)).toBe(110);
    expect(achievableTarget(7, [5, 6, 7, 8, 8], 0.2, 1)).toBe(8);
  });

  it("цель по чекам: при среднем ~136 и типичном разбросе — не «150 чеков»", () => {
    const counts = [128, 130, 132, 134, 135, 136, 136, 137, 138, 139, 140, 142];
    const peers = counts.flatMap((n, i) => days("2026-10-01", 3).map((d) => ({ ...shift(`p${i}`, d, 5_000_000, { receipts: n }) })));
    const fresh = days("2026-11-20", 3).map((d) => shift("new", d, 3_000_000, { receipts: 40 }));
    const p = buildProfile(fresh, peers);
    const goals = generateGoals(p, fresh, peers, { goalRewardKop: 15_000, minBonusKop: 5_000, maxBonusKop: 100_000, goalsPerShift: 3, shiftBudgetKop: null });
    const rc = goals.find((g) => g.kind === "RECEIPTS");
    expect(rc).toBeTruthy();
    expect(rc!.params.target).toBeLessThanOrEqual(Math.ceil(quantile(peers.map((s) => s.receipts), 0.75)));
    expect(rc!.params.target).toBeGreaterThan(136);
    expect(rc!.title).toMatch(/чеков за день$/);
  });

  it("вечернее окно — до конца дня: продажа в 22:25 идёт в цель «вечером»", () => {
    const a = aggregateReceipts([{ soldAt: new Date("2026-11-27T19:25:00Z"), totalKop: 45_000, refund: false, lines: [{ name: "Чиабатта с оливками", qtyMilli: 3000, amountKop: 45_000, category: "Хлеб" }] }]);
    const g = goalProgress("PRODUCT_QTY", { product: "Чиабатта с оливками", window: "evening", target: 9 }, a);
    expect(g.current).toBe(3);
    expect(g.label).toBe("3 из 9 шт");
  });
});

describe("коуч: без дубликатов целей", () => {
  it("uniqueLiveGoals оставляет одну цель каждого вида — самую раннюю живую или выполненную", () => {
    const goals = [
      { id: "b", kind: "RECEIPTS", status: "ACTIVE", createdAt: "2026-11-28T04:40:31.094Z" },
      { id: "a", kind: "RECEIPTS", status: "ACTIVE", createdAt: "2026-11-28T04:40:31.092Z" },
      { id: "c", kind: "RECEIPTS", status: "ACTIVE", createdAt: "2026-11-28T04:40:31.095Z" },
      { id: "d", kind: "PRODUCT_QTY", status: "ACHIEVED", createdAt: "2026-11-28T04:40:31.092Z" },
      { id: "e", kind: "PRODUCT_QTY", status: "ACTIVE", createdAt: "2026-11-28T04:40:31.094Z" },
      { id: "f", kind: "AVG_CHECK", status: "DISABLED", createdAt: "2026-11-28T04:40:31.090Z" },
    ];
    const out = uniqueLiveGoals(goals);
    expect(out.map((g) => g.id).sort()).toEqual(["a", "d"]);
  });
});

describe("факты для модели — суммы в рублях", () => {
  it("не отдаёт сырые копейки, чтобы модель не приняла 35000 за 35 000 ₽", () => {
    const line = readableCoachFacts({
      revenueKop: 321_500, normKop: 5_280_000, receipts: 6, avgCheckKop: 53_583,
      earnedKop: 35_000, goals: [{ title: "Средний чек", done: true, rewardKop: 20_000, label: "536 ₽" }, { title: "Выручка вечером", done: false, rewardKop: 15_000, label: "1 200 из 3 000 ₽" }],
      bestHour: 18, tip: "Предлагайте напиток к выпечке.",
    });
    expect(line).toMatch(/выручка: 3\s?215 ₽/);
    expect(line).toMatch(/норма: 52\s?800 ₽/);
    expect(line).toMatch(/бонус за смену: 350 ₽/);
    expect(line).not.toMatch(/321500/);
    expect(line).toMatch(/выполнена/);
    expect(line).toMatch(/не выполнена/);
  });
});

describe("QA11-BUG-9: начисления вне бюджета бонусов", () => {
  it("оплата доставок и чаевые прибавляются к заработанному и прогнозу, но не к темпу бонусов", () => {
    const input = { base: { payMode: "SHIFT" as const, baseKop: 0 }, shiftsWorked: 2, shiftsPlannedLeft: null, plannedShiftsMonth: null, dayOfMonth: 10, daysInMonth: 30, bonusesKop: 10_000, goalPotentialPerShiftKop: 0, goalHitRate: 0, budgetLeftKop: null };
    const plain = forecastMonth(input);
    const withExtra = forecastMonth({ ...input, extraEarnedKop: 15_000 });
    expect(withExtra.earnedKop).toBe(plain.earnedKop + 15_000);
    expect(withExtra.forecastKop).toBe(plain.forecastKop + 15_000);
    expect(withExtra.possibleKop).toBe(plain.possibleKop + 15_000);
  });
});
