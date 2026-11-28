import { beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { ownerClient, terminalSeller, type Client } from "../support/api";
import { db } from "@/server/db";
import { addDays, todayMsk } from "@/lib/dates";
import { syncOutletCoach } from "@/server/services/earnings";

let entityId: string;
let owner: Client;
beforeAll(async () => {
  entityId = (await db.legalEntity.findFirstOrThrow({ orderBy: { createdAt: "asc" } })).id;
  owner = await ownerClient();
  await owner.call("PATCH", "/earnings/settings", { monthlyBudgetKop: 500_000_000, goalsExpiry: true, goalsWeakSpot: true, goalsGeneric: true, goalsPerShift: 3 });
});

const d = (n: number) => new Date(`${addDays(todayMsk(), n)}T00:00:00Z`);

async function setup(tag: string) {
  const outlet = await db.outlet.create({ data: { legalEntityId: entityId, name: `Сроки-${tag}`, city: "Санкт-Петербург", status: "OPEN" } });
  const wh = await db.warehouse.create({ data: { legalEntityId: entityId, outletId: outlet.id, name: `Склад ${tag}` } });
  const product = await db.product.create({ data: { name: `Колбаса ${tag}`, priceKop: BigInt(29_900), outletIds: [outlet.id] } });
  const item = await db.stockItem.create({ data: { name: `Колбаса ${tag} (готовая)`, kind: "FINISHED", unit: "уп", productId: product.id, costKop: BigInt(18_000) } });
  const rec = (qty: number, days: number, batch: string) => db.stockMovement.create({ data: { legalEntityId: entityId, warehouseId: wh.id, itemId: item.id, type: "RECEIPT", qtyMilli: qty * 1000, date: new Date(), expiryDate: d(days), batchCode: batch } });
  await rec(12, 5, "early");
  await rec(20, 40, "late");
  return { outlet, wh, product, item };
}

describe("цели по срокам годности: полный путь через API", () => {
  it("при открытии смены кассир получает цель; продажа списывает партии по FEFO и двигает прогресс; без дублей", async () => {
    const tag = Math.random().toString(36).slice(2, 7);
    const { outlet, product, item } = await setup(tag);
    const t = await terminalSeller(outlet.id);
    const open = await t.c.call("POST", "/pos/shifts", { outletId: outlet.id, openingCashKop: 0 });
    expect(open.status).toBe(201);

    const coach = async () => (await t.c.call("GET", "/pos/coach")).data.today.goals as { id: string; kind: string; title: string; rewardKop: number; progress: { current: number }; untilLabel: string }[];
    const goals = await coach();
    const exp = goals.filter((g) => g.kind === "EXPIRY_SELL");
    expect(exp).toHaveLength(1);
    expect(exp[0].title).toContain(product.name);
    expect(exp[0].title).toContain("за штуку");
    expect(exp[0].untilLabel).toBeTruthy();
    // повторные обращения не создают дубли
    await Promise.all([coach(), coach(), t.c.call("GET", "/earnings/me")]);
    expect((await coach()).filter((g) => g.kind === "EXPIRY_SELL")).toHaveLength(1);
    expect(await db.coachGoal.count({ where: { outletId: outlet.id, kind: "EXPIRY_SELL" } })).toBe(1);
    expect(goals.length).toBeLessThanOrEqual(3);

    // плитка кассы помечена «срок»
    const cat = await t.c.call("GET", `/pos/catalog?outletId=${outlet.id}`);
    const tile = cat.data.products?.find((p: { id: string }) => p.id === product.id);
    expect(tile?.expiry?.units).toBeGreaterThan(0);

    // продажа 3 шт: первые партии — ранний срок (FEFO), прогресс 3
    const sell = (qty: number) => t.c.call("POST", "/pos/receipts", { clientId: randomUUID(), outletId: outlet.id, tenderedKop: 500_000, lines: [{ productId: product.id, qtyMilli: qty * 1000, priceKop: 29_900 }] });
    expect((await sell(3)).status).toBe(201);
    const issued = await db.stockMovement.findMany({ where: { itemId: item.id, type: "ISSUE" } });
    expect(issued.reduce((a, m) => a + m.qtyMilli, 0)).toBe(3_000);
    expect(issued.every((m) => m.batchCode === "early")).toBe(true);
    const after = (await coach()).find((g) => g.kind === "EXPIRY_SELL")!;
    expect(after.progress.current).toBe(3);

    // отчёт руководителя
    const team = await owner.call("GET", "/earnings/team");
    expect(team.status).toBe(200);
    const o = team.data.expiry.outlets.find((x: { outletId: string }) => x.outletId === outlet.id);
    expect(o.items[0].product).toBe(product.name);
    expect(o.items[0].soldUnits).toBe(3);
    expect(team.data.expiry.saved).toBeTruthy();
  });

  it("менеджер может отключить цели по срокам годности", async () => {
    const tag = Math.random().toString(36).slice(2, 7);
    const { outlet } = await setup(tag);
    expect((await owner.call("PATCH", "/earnings/settings", { goalsExpiry: false })).status).toBe(200);
    try {
      const t = await terminalSeller(outlet.id);
      expect((await t.c.call("POST", "/pos/shifts", { outletId: outlet.id, openingCashKop: 0 })).status).toBe(201);
      const goals = (await t.c.call("GET", "/pos/coach")).data.today.goals as { kind: string }[];
      expect(goals.some((g) => g.kind === "EXPIRY_SELL")).toBe(false);
    } finally {
      await owner.call("PATCH", "/earnings/settings", { goalsExpiry: true });
    }
  });

  it("лимит три цели на кассира и недостаточный бюджет не ломают выдачу", async () => {
    const tag = Math.random().toString(36).slice(2, 7);
    const { outlet } = await setup(tag);
    const t = await terminalSeller(outlet.id);
    expect((await t.c.call("POST", "/pos/shifts", { outletId: outlet.id, openingCashKop: 0 })).status).toBe(201);
    const goals = (await t.c.call("GET", "/pos/coach")).data.today.goals as { kind: string; rewardKop: number }[];
    expect(goals.length).toBeLessThanOrEqual(3);
    expect(goals[0].kind).toBe("EXPIRY_SELL");
  });
});

describe("слабые места: блок в «Мой заработок»", () => {
  it("у нового кассира блок есть и честно говорит, что данных мало; коллег по именам не видно", async () => {
    const tag = Math.random().toString(36).slice(2, 7);
    const outlet = await db.outlet.create({ data: { legalEntityId: entityId, name: `Слабые-${tag}`, city: "Санкт-Петербург", status: "OPEN" } });
    const t = await terminalSeller(outlet.id);
    const me = await t.c.call("GET", "/earnings/me");
    expect(me.status).toBe(200);
    expect(me.data.weakSpots).toBeTruthy();
    expect(me.data.weakSpots.ready).toBe(false);
    expect(typeof me.data.weakSpots.tip).toBe("string");
    expect(JSON.stringify(me.data.weakSpots)).not.toMatch(/peers|userName/);
  });
});

const q = (attach: number, n = 40) => ({ morning: { n, items: Math.round(n * 1.5), rev: n * 25_000, gross: n * 25_000, disc: 0, ret: 0, canc: 0, hrs: 4, drinkN: 30, attN: Math.round(30 * attach), tcRev: n * 8_000 } });
const stat = (outletId: string, userId: string, date: string, attach: number) => db.cashierShiftStat.create({
  data: { key: `test:${userId}:${date}:${randomUUID().slice(0, 6)}`, legalEntityId: entityId, outletId, userId, date: new Date(`${date}T00:00:00Z`), revenueKop: BigInt(40 * 25_000), receipts: 40, data: { hours: {}, categories: {}, products: {}, q: q(attach) } as never },
});

describe("слабые места: цель из чеков, прогресс по сменам и переход к следующему", () => {
  it("находит слабое место, ставит цель с «почему», держит один показатель и переходит дальше после серии смен", async () => {
    const tag = Math.random().toString(36).slice(2, 7);
    const outlet = await db.outlet.create({ data: { legalEntityId: entityId, name: `Рост-${tag}`, city: "Санкт-Петербург", status: "OPEN" } });
    const t = await terminalSeller(outlet.id);
    const today = todayMsk();
    for (let i = 0; i < 12; i++) {
      const date = addDays(today, -60 + i);
      await stat(outlet.id, t.user.id, date, 0.2);
      await stat(outlet.id, `peer-a-${tag}`, date, 0.6);
      await stat(outlet.id, `peer-b-${tag}`, date, 0.62);
    }
    const me = await t.c.call("GET", "/earnings/me");
    expect(me.status).toBe(200);
    const w = me.data.weakSpots;
    expect(w.ready).toBe(true);
    expect(w.focus).toBeTruthy();
    expect(w.focus.metric).toBe("ATTACH");
    expect(w.focus.why).toContain("Почему эта задача");
    expect(JSON.stringify(w)).not.toMatch(new RegExp(`peer-a-${tag}|peer-b-${tag}`));

    const goals = (await t.c.call("GET", "/pos/coach")).data.today.goals as { id: string; kind: string; title: string; reason: string | null }[];
    const weak = goals.filter((g) => g.kind === "WEAK_SPOT");
    expect(weak).toHaveLength(1);
    expect(weak[0].reason).toContain("у коллег");
    await Promise.all([t.c.call("GET", "/pos/coach"), t.c.call("GET", "/earnings/me")]);
    expect(await db.coachGoal.count({ where: { userId: t.user.id, kind: "WEAK_SPOT", status: { in: ["ACTIVE", "PROPOSED"] } } })).toBe(1);
    expect(await db.coachWeakSpot.count({ where: { userId: t.user.id, status: "ACTIVE" } })).toBe(1);

    // три смены подряд на уровне порога → подтянуто, коуч переходит дальше
    const spot = await db.coachWeakSpot.findFirstOrThrow({ where: { userId: t.user.id, status: "ACTIVE" } });
    await db.coachWeakSpot.update({ where: { id: spot.id }, data: { startedOn: new Date(`${addDays(today, -10)}T00:00:00Z`) } });
    for (const n of [-4, -3, -2]) await stat(outlet.id, t.user.id, addDays(today, n), 0.6);
    await db.coachGoal.updateMany({ where: { userId: t.user.id, kind: "WEAK_SPOT" }, data: { status: "DISABLED" } });
    const after = await t.c.call("GET", "/earnings/me");
    expect(after.data.weakSpots.mastered.map((m: { key: string }) => m.key)).toContain("ATTACH:morning");
    expect(after.data.weakSpots.focus?.key).not.toBe("ATTACH:morning");
  });
});

describe("слабые места: цель добавляется в уже выданный набор дня", () => {
  it("если набор на день есть без слабого места, оно встаёт вместо самой дешёвой обычной цели; лимит три сохраняется", async () => {
    const tag = Math.random().toString(36).slice(2, 7);
    const outlet = await db.outlet.create({ data: { legalEntityId: entityId, name: `Добор-${tag}`, city: "Санкт-Петербург", status: "OPEN" } });
    const t = await terminalSeller(outlet.id);
    const today = todayMsk();
    for (let i = 0; i < 12; i++) {
      const date = addDays(today, -60 + i);
      await stat(outlet.id, t.user.id, date, 0.2);
      await stat(outlet.id, `peer-a-${tag}`, date, 0.6);
      await stat(outlet.id, `peer-b-${tag}`, date, 0.62);
    }
    const mk = (kind: "PRODUCT_QTY" | "AVG_CHECK" | "RECEIPTS", reward: number) => db.coachGoal.create({ data: { legalEntityId: entityId, outletId: outlet.id, userId: t.user.id, date: new Date(`${today}T00:00:00Z`), kind, title: `Цель ${kind}`, params: { target: 5, window: null }, rewardKop: BigInt(reward), status: "ACTIVE" } });
    await mk("PRODUCT_QTY", 15_000); await mk("AVG_CHECK", 6_000); await mk("RECEIPTS", 11_000);
    const goals = (await t.c.call("GET", "/pos/coach")).data.today.goals as { kind: string }[];
    expect(goals.map((g) => g.kind).sort()).toEqual(["PRODUCT_QTY", "RECEIPTS", "WEAK_SPOT"]);
    expect((await db.coachGoal.findFirstOrThrow({ where: { userId: t.user.id, kind: "AVG_CHECK" } })).status).toBe("DISABLED");
    await t.c.call("GET", "/pos/coach");
    expect(await db.coachGoal.count({ where: { userId: t.user.id, kind: "WEAK_SPOT" } })).toBe(1);
  });
});

describe("цели по срокам: пересчёт при заходе в кассу", () => {
  it("раздутая или устаревшая цель приводится к реальному объёму дня, цели ушедших кассиров не мешают", async () => {
    const tag = Math.random().toString(36).slice(2, 7);
    const { outlet } = await setup(tag);
    const t = await terminalSeller(outlet.id);
    expect((await t.c.call("POST", "/pos/shifts", { outletId: outlet.id, openingCashKop: 0 })).status).toBe(201);
    const mine = await db.coachGoal.findFirstOrThrow({ where: { userId: t.user.id, kind: "EXPIRY_SELL" } });
    const target = (mine.params as { target: number }).target;
    await db.coachGoal.update({ where: { id: mine.id }, data: { params: { ...(mine.params as object), target: target + 7 } as never } });
    // устаревшая цель кассира, которого в смене нет
    const other = await terminalSeller(outlet.id);
    await db.coachGoal.create({ data: { legalEntityId: entityId, outletId: outlet.id, userId: other.user.id, date: mine.date, kind: "EXPIRY_SELL", dedupeKey: mine.dedupeKey, title: "x", params: mine.params as never, rewardKop: BigInt(1000), status: "ACTIVE" } });
    await syncOutletCoach(entityId, outlet.id, t.user.id, true);
    const after = await db.coachGoal.findUniqueOrThrow({ where: { id: mine.id } });
    expect((after.params as { target: number }).target).toBe(target);
  });
});
