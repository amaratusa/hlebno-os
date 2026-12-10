import { beforeAll, describe, expect, it } from "vitest";
import { ownerClient, terminalSeller, userClient, type Client } from "../support/api";
import { db } from "@/server/db";
import { randomUUID } from "node:crypto";
import { todayMsk } from "@/lib/dates";

const monthOf = (d: string) => d.slice(0, 7);

const TEST_BUDGET_KOP = 500_000_000;
let entityId: string;
let owner: Client;

beforeAll(async () => {
  entityId = (await db.legalEntity.findFirstOrThrow({ orderBy: { createdAt: "asc" } })).id;
  owner = await ownerClient();
  // Тестовая база не очищается между запусками: бюджет месяца накапливает начисления прошлых прогонов, поэтому даём запас.
  await owner.call("PATCH", "/earnings/settings", { monthlyBudgetKop: TEST_BUDGET_KOP });
});

describe("Мой заработок: доступ", () => {
  it("собственнику нет личной страницы заработка, но доступна мотивация команды", async () => {
    expect((await owner.call("GET", "/earnings/me")).status).toBe(403);
    const team = await owner.call("GET", "/earnings/team");
    expect(team.status).toBe(200);
    expect(team.data.budget.budgetKop).toBeGreaterThan(0);
  });

  it("продавец видит только свой заработок и не видит команду и чужие настройки", async () => {
    const s = await userClient("SELLER", { entities: [entityId] });
    const me = await s.c.call("GET", "/earnings/me");
    expect(me.status).toBe(200);
    expect(me.data.tasks).toEqual([]);
    expect(me.data.coach).toBeTruthy();
    expect((await s.c.call("GET", "/earnings/team")).status).toBe(403);
    expect((await s.c.call("PATCH", "/earnings/settings", { monthlyBudgetKop: 1 })).status).toBe(403);
    expect((await s.c.call("PATCH", `/earnings/profiles/${s.user.id}`, { baseKop: 99_999_900 })).status).toBe(403);
    expect((await s.c.call("POST", `/earnings/users/${s.user.id}/adjustments`, { kind: "ADJUST", amountKop: 100_000, title: "Сам себе премия" })).status).toBe(403);
    expect((await s.c.call("GET", `/earnings/payroll/${monthOf(todayMsk())}`)).status).toBe(403);
  });

  it("кассир на терминале по PIN получает виджет коуча (норма и цели)", async () => {
    const outlet = await db.outlet.create({ data: { legalEntityId: entityId, name: `Коуч-${Math.random().toString(36).slice(2, 6)}`, city: "Санкт-Петербург", status: "OPEN" } });
    const t = await terminalSeller(outlet.id);
    const r = await t.c.call("GET", "/pos/coach");
    expect(r.status).toBe(200);
    expect(r.data.today).toBeTruthy();
    expect(r.data.today.normKop).toBeGreaterThan(0);
  });
});

describe("Мой заработок: задачи с наградой и расчётный лист", () => {
  it("задача с наградой: выполнил → руководитель подтвердил → сумма в заработке; повторно нельзя", async () => {
    const s = await userClient("SELLER", { entities: [entityId] });
    const t = await owner.call("POST", "/work-tasks", { title: "Переставить витрину (тест)", assigneeId: s.user.id, rewardKop: 30_000 });
    expect(t.status).toBe(201);
    expect((await owner.call("POST", `/earnings/tasks/${t.data.id}/decide`, { approve: true })).status).toBe(409);
    expect((await s.c.call("POST", `/work-tasks/${t.data.id}/status`, { status: "DONE" })).status).toBe(200);
    expect((await db.workTask.findUniqueOrThrow({ where: { id: t.data.id } })).rewardStatus).toBe("PENDING");
    expect((await s.c.call("POST", `/earnings/tasks/${t.data.id}/decide`, { approve: true })).status).toBe(403);
    const ok = await owner.call("POST", `/earnings/tasks/${t.data.id}/decide`, { approve: true });
    expect(ok.status).toBe(200);
    expect(ok.data.amountKop).toBe(30_000);
    expect((await owner.call("POST", `/earnings/tasks/${t.data.id}/decide`, { approve: true })).status).toBe(409);
    const me = await s.c.call("GET", "/earnings/me");
    expect(me.data.breakdown.tasksKop).toBe(30_000);
    expect(me.data.earnedKop).toBeGreaterThanOrEqual(30_000);
    expect(me.data.tasks.map((x: { id: string }) => x.id)).toContain(t.data.id);
    const other = await userClient("SELLER", { entities: [entityId] });
    const om = await other.c.call("GET", "/earnings/me");
    expect(om.data.tasks).toEqual([]);
    expect(om.data.breakdown.tasksKop).toBe(0);
  });

  it("месячный бюджет бонусов ограничивает награду", async () => {
    await owner.call("PATCH", "/earnings/settings", { monthlyBudgetKop: 0 });
    try {
      const s = await userClient("SELLER", { entities: [entityId] });
      const t = await owner.call("POST", "/work-tasks", { title: "Вне бюджета (тест)", assigneeId: s.user.id, rewardKop: 50_000 });
      await s.c.call("POST", `/work-tasks/${t.data.id}/status`, { status: "DONE" });
      const r = await owner.call("POST", `/earnings/tasks/${t.data.id}/decide`, { approve: true });
      expect(r.status).toBe(200);
      expect(r.data.capped).toBe(true);
      expect(r.data.amountKop).toBe(0);
    } finally {
      await owner.call("PATCH", "/earnings/settings", { monthlyBudgetKop: TEST_BUDGET_KOP });
    }
  });

  it("утверждение расчётного листа создаёт плановый расход «Заработная плата», возврат в черновик его снимает", async () => {
    const month = monthOf(todayMsk());
    const s = await userClient("SELLER", { entities: [entityId] });
    expect((await owner.call("PATCH", `/earnings/profiles/${s.user.id}`, { payMode: "MONTHLY", baseKop: 6_000_000 })).status).toBe(200);
    const sheet = await owner.call("GET", `/earnings/payroll/${month}`);
    expect(sheet.status).toBe(200);
    expect(sheet.data.lines.some((l: { userId: string }) => l.userId === s.user.id)).toBe(true);
    await db.account.create({ data: {
      legalEntityId: sheet.data.legalEntityId, name: "Тестовый счёт зарплаты", type: "BANK", openingDate: new Date("2026-01-01"),
    } });
    const { c: fm } = await userClient("FINANCE_MANAGER", { entities: [sheet.data.legalEntityId] });
    expect((await fm.call("POST", `/earnings/payroll/${month}/approve`, {})).status).toBe(403);
    const ap = await owner.call("POST", `/earnings/payroll/${month}/approve`, {});
    expect(ap.status, JSON.stringify(ap.data)).toBe(200);
    const tx = await db.transaction.findUniqueOrThrow({ where: { id: ap.data.transactionId } });
    expect(tx.kind).toBe("EXPENSE");
    expect(tx.status).toBe("PLANNED");
    expect(Number(tx.amountKop)).toBe(sheet.data.totalKop);
    expect((await owner.call("POST", `/earnings/payroll/${month}/approve`, {})).status).toBe(409);
    // финменеджер согласует расходы, но не расчётный лист ФОТ: ни утвердить, ни вернуть в черновик
    expect((await fm.call("POST", `/earnings/payroll/${month}/reopen`, {})).status).toBe(403);
    expect((await owner.call("POST", `/earnings/payroll/${month}/reopen`, {})).status).toBe(200);
    const after = await db.transaction.findUnique({ where: { id: ap.data.transactionId } });
    expect(after?.status).toBe("CANCELLED");
  });
});

describe("цели коуча: живой прогресс по чекам кассира за весь день", () => {
  it("продажа сразу двигает цель; закрытие смены не «замораживает» её — вторая смена дня продолжает счёт и выполняет цель", async () => {
    const tag = Math.random().toString(36).slice(2, 7);
    const outlet = await db.outlet.create({ data: { legalEntityId: entityId, name: `Цели-${tag}`, city: "Санкт-Петербург", status: "OPEN" } });
    const wh = await db.warehouse.create({ data: { legalEntityId: entityId, outletId: outlet.id, name: `Склад ${tag}` } });
    void wh;
    const bread = await db.product.create({ data: { name: `Чиабатта ${tag}`, priceKop: BigInt(15000), outletIds: [outlet.id] } });
    const t = await terminalSeller(outlet.id);
    const today = todayMsk();
    const goal = await db.coachGoal.create({ data: { legalEntityId: entityId, outletId: outlet.id, userId: t.user.id, date: new Date(`${today}T00:00:00Z`), kind: "PRODUCT_QTY", title: `Продай 5 шт «${bread.name}»`, params: { product: bread.name, target: 5, window: null }, rewardKop: BigInt(15000), status: "ACTIVE" } });
    const coachGoal = async () => (await t.c.call("GET", "/pos/coach")).data.today.goals.find((g: { id: string }) => g.id === goal.id);
    expect((await coachGoal()).progress.current).toBe(0);

    const sell = (qty: number) => t.c.call("POST", "/pos/receipts", { clientId: randomUUID(), outletId: outlet.id, tenderedKop: 100_000, lines: [{ productId: bread.id, qtyMilli: qty * 1000, priceKop: 15000 }] });
    const sh1 = (await t.c.call("POST", "/pos/shifts", { outletId: outlet.id, openingCashKop: 0 })).data.shift;
    expect((await sell(3)).status).toBe(201);
    const g1 = await coachGoal();
    expect(g1.progress.current).toBe(3);
    expect(g1.progress.label).toBe("3 из 5 шт");

    expect((await t.c.call("POST", `/pos/shifts/${sh1.id}/close`, { countedCashKop: 45_000 })).status).toBe(200);
    if ((await t.c.call("GET", "/pos/coach")).status !== 200) {
      expect((await t.c.call("POST", "/terminal/login", { userId: t.user.id, pin: "4826" })).status).toBe(200);
    }
    const afterClose = await coachGoal();
    expect(afterClose.status).toBe("ACTIVE");
    expect(afterClose.progress.current).toBe(3);
    expect((await db.coachGoal.findUniqueOrThrow({ where: { id: goal.id } })).status).toBe("ACTIVE");

    const sh2 = (await t.c.call("POST", "/pos/shifts", { outletId: outlet.id, openingCashKop: 0 })).data.shift;
    expect((await sell(2)).status).toBe(201);
    const g2 = await coachGoal();
    expect(g2.progress.current).toBe(5);
    expect(g2.progress.done).toBe(true);
    expect((await t.c.call("POST", `/pos/shifts/${sh2.id}/close`, { countedCashKop: 30_000 })).status).toBe(200);
    if ((await t.c.call("GET", "/pos/coach")).status !== 200) await t.c.call("POST", "/terminal/login", { userId: t.user.id, pin: "4826" });
    await t.c.call("GET", "/pos/coach");
    expect((await db.coachGoal.findUniqueOrThrow({ where: { id: goal.id } })).status).toBe("ACHIEVED");
    const entry = await db.earningEntry.findUnique({ where: { key: `goal:${goal.id}` } });
    expect(Number(entry?.amountKop)).toBe(15000);
  });

  it("если за кассой собственник, виджет не показывает чужие цели, а объясняет почему", async () => {
    const r = await owner.call("GET", "/pos/coach");
    expect(r.status).toBe(200);
    expect(r.data.today).toBeNull();
    expect(r.data.note).toMatch(/у сотрудников/);
  });
});

describe("цели коуча: без дубликатов и смена через полночь", () => {
  async function peerHistory(outletId: string) {
    const peer = await userClient("SELLER", { entities: [entityId] });
    const rows = [];
    for (let i = 1; i <= 20; i++) {
      const d = new Date(Date.now() - i * 86_400_000);
      const date = todayMsk(d);
      rows.push({
        key: `test-peer:${peer.user.id}:${date}:${outletId}`,
        legalEntityId: entityId, outletId, userId: peer.user.id,
        date: new Date(`${date}T00:00:00Z`),
        revenueKop: BigInt(5_000_000), receipts: 128 + (i % 12),
        data: { hours: { "18": { r: 1_500_000, n: 40 } }, categories: { "Выпечка": 4_000_000 }, products: { "Чиабатта с оливками": { q: 8, r: 0, w: { evening: 8 }, c: "Выпечка" } } },
        normKop: BigInt(5_000_000),
      });
    }
    await db.cashierShiftStat.createMany({ data: rows });
    return peer;
  }

  it("параллельные запросы не создают дубликаты целей на день", async () => {
    const outlet = await db.outlet.create({ data: { legalEntityId: entityId, name: `Гонка-${Math.random().toString(36).slice(2, 6)}`, city: "Санкт-Петербург", status: "OPEN" } });
    await peerHistory(outlet.id);
    const t = await terminalSeller(outlet.id);
    const results = await Promise.all([
      t.c.call("GET", "/pos/coach"),
      t.c.call("GET", "/pos/coach"),
      t.c.call("GET", "/pos/coach"),
      t.c.call("GET", "/earnings/me/today"),
      t.c.call("GET", "/pos/coach"),
    ]);
    for (const r of results) expect(r.status).toBe(200);
    const titles = (results[0].data.today.goals as { title: string; kind: string }[]).map((g) => g.kind);
    expect(titles.length).toBeGreaterThanOrEqual(1);
    expect(titles.length).toBeLessThanOrEqual(3);
    expect(new Set(titles).size).toBe(titles.length);
    const today = todayMsk();
    const live = await db.coachGoal.count({ where: { userId: t.user.id, date: new Date(`${today}T00:00:00Z`), status: { in: ["ACTIVE", "PROPOSED"] } } });
    expect(live).toBe(titles.length);
    expect(live).toBeLessThanOrEqual(3);
  });

  it("смена через полночь: вчерашние цели закрываются по вчерашним чекам, сегодняшние считаются отдельно", async () => {
    const tag = Math.random().toString(36).slice(2, 7);
    const outlet = await db.outlet.create({ data: { legalEntityId: entityId, name: `Полночь-${tag}`, city: "Санкт-Петербург", status: "OPEN" } });
    const bread = await db.product.create({ data: { name: `Чиабатта ${tag}`, priceKop: BigInt(15000), outletIds: [outlet.id] } });
    const t = await terminalSeller(outlet.id);
    const today = todayMsk();
    const ymd = (d: Date) => todayMsk(d);
    const yesterday = ymd(new Date(Date.parse(`${today}T00:00:00+03:00`) - 86_400_000));
    const goal = await db.coachGoal.create({
      data: { legalEntityId: entityId, outletId: outlet.id, userId: t.user.id, date: new Date(`${yesterday}T00:00:00Z`), kind: "PRODUCT_QTY", title: `Продай 3 шт «${bread.name}»`, params: { product: bread.name, target: 3, window: null }, rewardKop: BigInt(15000), status: "ACTIVE" },
    });
    const sh = (await t.c.call("POST", "/pos/shifts", { outletId: outlet.id, openingCashKop: 0 })).data.shift;
    await db.posShift.update({ where: { id: sh.id }, data: { openedAt: new Date(`${yesterday}T21:00:00+03:00`) } });
    const sold = await t.c.call("POST", "/pos/receipts", { clientId: randomUUID(), outletId: outlet.id, tenderedKop: 100_000, lines: [{ productId: bread.id, qtyMilli: 3000, priceKop: 15000 }] });
    expect(sold.status).toBe(201);
    await db.posReceipt.update({ where: { id: sold.data.receipt.id }, data: { soldAt: new Date(`${yesterday}T21:30:00+03:00`) } });
    const todaySale = await t.c.call("POST", "/pos/receipts", { clientId: randomUUID(), outletId: outlet.id, tenderedKop: 100_000, lines: [{ productId: bread.id, qtyMilli: 2000, priceKop: 15000 }] });
    expect(todaySale.status).toBe(201);
    const coach = await t.c.call("GET", "/pos/coach");
    expect(coach.status).toBe(200);
    expect((await db.coachGoal.findUniqueOrThrow({ where: { id: goal.id } })).status).toBe("ACHIEVED");
    const entry = await db.earningEntry.findUnique({ where: { key: `goal:${goal.id}` } });
    expect(Number(entry?.amountKop)).toBe(15_000);
    const todayQty = (coach.data.today.goals as { kind: string; progress: { current: number } }[]).find((g) => g.kind === "PRODUCT_QTY");
    if (todayQty) expect(todayQty.progress.current).toBe(2);
    // в виджете только цели сегодняшнего дня, вчерашняя выполненная туда не попадает
    expect((coach.data.today.goals as { id: string }[]).some((g) => g.id === goal.id)).toBe(false);
    expect((await t.c.call("POST", `/pos/shifts/${sh.id}/close`, { countedCashKop: 75_000 })).status).toBe(200);
  });
});

describe("QA11-BUG-9: оплата доставок и подтверждённые чаевые входят в «Заработано»", () => {
  it("курьер видит чаевые и оплату доставок в earnedKop и прогнозе", async () => {
    const k = await userClient("COURIER", { entities: [entityId] });
    const before = await k.c.call("GET", "/earnings/me");
    expect(before.status).toBe(200);
    const today = todayMsk();
    const base = { legalEntityId: entityId, userId: k.user.id, month: monthOf(today), date: new Date(`${today}T00:00:00Z`), status: "CONFIRMED" as const };
    await db.earningEntry.create({ data: { ...base, key: `qa11-tip:${randomUUID()}`, kind: "TIP", amountKop: BigInt(15_000), title: "Чаевые за заказ (тест)", sourceType: "TIP", sourceId: randomUUID() } });
    await db.earningEntry.create({ data: { ...base, key: `qa11-order:${randomUUID()}`, kind: "DELIVERY_ORDER", amountKop: BigInt(5_000), title: "За доставку (тест)", sourceType: "DELIVERY_ORDER", sourceId: randomUUID() } });
    await db.earningEntry.create({ data: { ...base, key: `qa11-rej:${randomUUID()}`, kind: "TIP", amountKop: BigInt(99_000), title: "Отклонено (тест)", status: "REJECTED", sourceType: "TIP", sourceId: randomUUID() } });
    const me = await k.c.call("GET", "/earnings/me");
    expect(me.data.breakdown.tipsKop).toBe(15_000);
    expect(me.data.breakdown.deliveryKop).toBe(5_000);
    expect(me.data.earnedKop - before.data.earnedKop).toBe(20_000);
    expect(me.data.forecastKop - before.data.forecastKop).toBe(20_000);
  });
});

describe("QA11: чаевые и оплата доставок не входят в расчётный лист и проводку ФОТ", () => {
  it("«Заработано» их показывает, а лист, снимок листа и плановый расход «Заработная плата» — только ставка и бонусы", async () => {
    const month = monthOf(todayMsk());
    const k = await userClient("COURIER", { entities: [entityId] });
    expect((await owner.call("PATCH", `/earnings/profiles/${k.user.id}`, { payMode: "MONTHLY", baseKop: 3_000_000 })).status).toBe(200);
    const today = todayMsk();
    const base = { legalEntityId: entityId, userId: k.user.id, month, date: new Date(`${today}T00:00:00Z`), status: "CONFIRMED" as const };
    await db.earningEntry.create({ data: { ...base, key: `qa11-pay-tip:${randomUUID()}`, kind: "TIP", amountKop: BigInt(15_000), title: "Чаевые (тест)", sourceType: "TIP", sourceId: randomUUID() } });
    await db.earningEntry.create({ data: { ...base, key: `qa11-pay-ord:${randomUUID()}`, kind: "DELIVERY_ORDER", amountKop: BigInt(5_000), title: "За доставку (тест)", sourceType: "DELIVERY_ORDER", sourceId: randomUUID() } });
    await db.earningEntry.create({ data: { ...base, key: `qa11-pay-km:${randomUUID()}`, kind: "DELIVERY_KM", amountKop: BigInt(700), title: "Километры (тест)", sourceType: "DELIVERY_KM", sourceId: randomUUID() } });

    const me = await k.c.call("GET", "/earnings/me");
    expect(me.data.breakdown.tipsKop).toBe(15_000);
    expect(me.data.breakdown.deliveryKop).toBe(5_700);

    const sheet = await owner.call("GET", `/earnings/payroll/${month}`);
    expect(sheet.status).toBe(200);
    const line = sheet.data.lines.find((l: { userId: string }) => l.userId === k.user.id);
    expect(line).toBeTruthy();
    expect(line.totalKop).toBe(line.baseKop);
    expect(Object.keys(line).filter((key) => /tip|deliver/i.test(key))).toEqual([]);

    const approved = await owner.call("POST", `/earnings/payroll/${month}/approve`, {});
    expect(approved.status, JSON.stringify(approved.data)).toBe(200);
    const saved = await db.payrollSheet.findFirstOrThrow({ where: { legalEntityId: sheet.data.legalEntityId, month } });
    const savedLine = (saved.lines as { userId: string }[]).find((l) => l.userId === k.user.id)!;
    expect(Object.keys(savedLine).filter((key) => /tip|deliver/i.test(key))).toEqual([]);
    expect(Number((await db.transaction.findUniqueOrThrow({ where: { id: approved.data.transactionId } })).amountKop)).toBe(sheet.data.totalKop);
    expect((await owner.call("POST", `/earnings/payroll/${month}/reopen`, {})).status).toBe(200);
  });
});
