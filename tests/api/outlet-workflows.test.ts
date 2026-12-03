import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ownerClient, userClient } from "../support/api";
import { db } from "@/server/db";
import { addDays, todayMsk } from "@/lib/dates";

const day = todayMsk();

async function locations() {
  const org = await db.legalEntity.create({ data: { name: "Проверка точек" } });
  const a = await db.outlet.create({ data: { legalEntityId: org.id, name: "А · пекарня", city: "Тест" } });
  const b = await db.outlet.create({ data: { legalEntityId: org.id, name: "Б · пекарня", city: "Тест" } });
  const wa = await db.warehouse.create({ data: { legalEntityId: org.id, outletId: a.id, name: "А · склад" } });
  const wb = await db.warehouse.create({ data: { legalEntityId: org.id, outletId: b.id, name: "Б · склад" } });
  return { org, a, b, wa, wb };
}

describe("Связки складов, кассы, заказов и финансов", () => {
  it("закупка считается по складам, черновик не скрывает дефицит, приёмка остаётся частичной", async () => {
    const owner = await ownerClient();
    const { org, a, wa, wb } = await locations();
    const item = await db.stockItem.create({ data: { name: "Дрожжи для проверки склада", kind: "RAW", unit: "кг", minQtyMilli: 1500 } });
    const sup = await db.supplier.create({ data: { name: "Тест поставки дрожжей" } });
    await db.stockMovement.create({ data: { legalEntityId: org.id, itemId: item.id, warehouseId: wa.id, type: "ADJUSTMENT", qtyMilli: -4150, date: new Date(day), reason: "Учебный остаток после выпуска" } });
    const order = async (warehouseId: string, qtyMilli: number) => {
      const r = await owner.call("POST", "/purchase-orders", { legalEntityId: org.id, warehouseId, supplierId: sup.id, date: day, lines: [{ itemId: item.id, qtyMilli, priceKop: 15000 }] });
      expect(r.status).toBe(201);
      return r.data;
    };
    const send = async (id: string) => {
      expect((await owner.call("POST", `/purchase-orders/${id}/approve`)).status).toBe(200);
      expect((await owner.call("POST", `/purchase-orders/${id}/send`)).status).toBe(200);
    };
    await send((await order(wb.id, 30_000)).id);
    const po = await order(wa.id, 6000);
    const check = async () => {
      const r = await owner.call("GET", "/purchase-orders/recommendations");
      expect(r.status).toBe(200);
      return r.data.find((x: { itemId: string; warehouse: { id: string } }) => x.itemId === item.id && x.warehouse.id === wa.id);
    };
    expect(await check()).toMatchObject({ onHandMilli: -4150, onOrderMilli: 0, recommendMilli: 5650 });
    await send(po.id);
    expect(await check()).toMatchObject({ onHandMilli: -4150, onOrderMilli: 6000, recommendMilli: 0 });
    const account = await db.account.create({ data: { legalEntityId: org.id, outletId: a.id, name: "Оплата сырья", type: "BANK", openingDate: new Date() } });
    const receive = (qtyMilli: number) => owner.call("POST", `/purchase-orders/${po.id}/receive`, { date: day, createExpense: true, accountId: account.id, lines: [{ lineId: po.lines[0].id, qtyMilli }] });
    const p = await receive(3000);
    expect(p.status).toBe(200);
    expect(p.data).toMatchObject({ status: "SENT", lines: [{ receivedMilli: 3000 }] });
    expect(await check()).toMatchObject({ onHandMilli: -1150, onOrderMilli: 3000, recommendMilli: 0 });
    expect((await receive(4000)).status).toBe(400);
    expect((await receive(3000)).data.status).toBe("RECEIVED");
    expect(await check()).toBeUndefined();
    const txs = await db.transaction.findMany({ where: { accountId: account.id } });
    expect(txs).toHaveLength(2);
    expect(txs.every(t => t.outletId === a.id && t.amountKop === BigInt(45000))).toBe(true);
    await db.stockMovement.create({ data: { legalEntityId: org.id, itemId: item.id, warehouseId: wb.id, type: "RECEIPT", qtyMilli: 50_000, date: new Date(day) } });
    const recipe = await db.recipe.create({ data: { familyId: randomUUID(), name: "План по складу", yieldQty: 1, ingredients: { create: [{ itemId: item.id, qtyMilli: 2500 }] } } });
    await db.productionTask.create({ data: { legalEntityId: org.id, warehouseId: wa.id, recipeId: recipe.id, plannedQty: 1, date: new Date(day) } });
    const needs = await owner.call("GET", `/production/needs?from=${day}&to=${day}`);
    expect(needs.data.find((x: { itemId: string }) => x.itemId === item.id)).toMatchObject({ warehouse: { id: wa.id }, onHandMilli: 1850, shortageMilli: 650 });

  });

  it("управляющему доступна своя касса, чек нельзя удалить из журнала, возврат уменьшает финансы", async () => {
    const owner = await ownerClient();
    const { org, a, b } = await locations();
    const manager = await userClient("OUTLET_MANAGER", { entities: [org.id] });
    await db.employee.create({ data: { userId: manager.user.id, fullName: manager.user.name, position: "Управляющий", outletId: a.id, legalEntityId: org.id } });
    const boot = await manager.c.call("GET", "/pos/bootstrap");
    expect(boot.status).toBe(200);
    expect(boot.data.outlets).toEqual([{ id: a.id, name: a.name }]);
    expect(boot.data.outletId).toBe(a.id);
    const ownerBoot = await owner.call("GET", `/pos/bootstrap?outletId=${b.id}`);
    expect(ownerBoot.data.outlets.map((o: { id: string }) => o.id)).toEqual(expect.arrayContaining([a.id, b.id]));
    expect((await owner.call("POST", "/pos/display/session", { outletId: a.id, terminalKey: randomUUID() })).status).toBe(200);
    expect((await owner.call("POST", "/pos/display/session", { outletId: b.id, terminalKey: randomUUID() })).status).toBe(200);
    const screen = await manager.c.call("GET", "/pos/display");
    expect(screen.status).toBe(200);
    expect(screen.data.outletId).toBe(a.id);

    const loggedIn = await manager.c.call("POST", "/pos/pin", { pin: "529614" });
    expect(loggedIn.status).toBe(200);
    expect((await manager.c.call("POST", "/pos/cashier", { outletId: a.id, userId: manager.user.id, pin: "529614" })).status).toBe(200);
    const cash = await db.account.create({ data: { legalEntityId: org.id, outletId: a.id, name: "Касса точки", type: "CASH", openingDate: new Date() } });
    const card = await db.account.create({ data: { legalEntityId: org.id, outletId: a.id, name: "Эквайринг", type: "BANK", openingDate: new Date() } });
    expect((await owner.call("PATCH", "/finance/pos-revenue", { outletId: a.id, mode: "SHIFT", cashAccountId: cash.id, cardAccountId: card.id, enabled: true })).status).toBe(200);
    const p = await db.product.create({ data: { name: "Багет для проверки кассы", priceKop: BigInt(16000) } });
    const sh = await manager.c.call("POST", "/pos/shifts", { outletId: a.id, openingCashKop: 100000 });
    expect(sh.status).toBe(201);
    const sale = await manager.c.call("POST", "/pos/receipts", { clientId: randomUUID(), outletId: a.id, lines: [{ productId: p.id, qtyMilli: 1000, priceKop: 16000 }], tenderedKop: 16000 });
    expect(sale.status).toBe(201);
    const receipt = sale.data.receipt;
    expect((await owner.call("DELETE", `/sales/${receipt.saleId}`)).status).toBe(409);
    expect((await manager.c.call("POST", `/pos/shifts/${sh.data.shift.id}/close`, { countedCashKop: 116000 })).status).toBe(200);
    const next = await owner.call("POST", "/pos/shifts", { outletId: a.id, openingCashKop: 100000 });
    expect(next.status).toBe(201);
    expect((await owner.call("POST", `/pos/receipts/${receipt.id}/refund`, { clientId: randomUUID(), lines: [{ lineId: receipt.lines[0].id, qtyMilli: 1000 }] })).status).toBe(201);
    const closed = await owner.call("POST", `/pos/shifts/${next.data.shift.id}/close`, { countedCashKop: 84000 });
    expect(closed.data.finance).toMatchObject({ ok: true, posted: 1 });
    const out = await db.transaction.findFirst({ where: { accountId: cash.id, sourceId: next.data.shift.id } });
    expect(out).toMatchObject({ kind: "EXPENSE", amountKop: BigInt(16000), status: "COMPLETED" });
  });

  it("ночная смена попадает ровно в один московский день", async () => {
    const owner = await ownerClient();
    const cashier = await db.user.findUniqueOrThrow({ where: { email: "owner@test.local" } });
    const { org, a } = await locations();
    const cash = await db.account.create({ data: { legalEntityId: org.id, outletId: a.id, name: "Касса точки", type: "CASH", openingDate: new Date(day) } });
    const card = await db.account.create({ data: { legalEntityId: org.id, outletId: a.id, name: "Эквайринг", type: "BANK", openingDate: new Date(day) } });
    expect((await owner.call("PATCH", "/finance/pos-revenue", { outletId: a.id, mode: "DAY", cashAccountId: cash.id, cardAccountId: card.id, enabled: true })).status).toBe(200);
    for (const [i, stamp, amount] of [[1, "2026-12-01T22:35:00+03:00", 10000], [2, "2026-12-02T00:30:00+03:00", 20000]] as const) {
      const dt = new Date(stamp);
      const shift = await db.posShift.create({ data: { legalEntityId: org.id, outletId: a.id, number: i, status: "CLOSED", openedAt: dt, closedAt: dt, openedById: cashier.id } });
      await db.posReceipt.create({ data: { clientId: randomUUID(), legalEntityId: org.id, outletId: a.id, shiftId: shift.id, number: 1, cashierId: cashier.id, soldAt: dt, status: "FISCALIZED", fiscalMode: "emulator", subtotalKop: BigInt(amount), totalKop: BigInt(amount), cashKop: BigInt(amount) } });
    }
    const backfill = await owner.call("POST", "/finance/pos-revenue/backfill", { outletId: a.id });
    expect(backfill.status).toBe(200);
    const txs = await db.transaction.findMany({ where: { accountId: cash.id, source: "POS_DAY", status: "COMPLETED" }, orderBy: { date: "asc" } });
    expect(txs.map(t => [t.date.toISOString().slice(0,10), Number(t.amountKop)])).toEqual([["2026-12-01", 10000], ["2026-12-02", 20000]]);
  });

  it("перенос и восстановление заказа синхронизируют доставку; будущая цена поставщика не подменяет текущую", async () => {
    const owner = await ownerClient();
    const { org, a } = await locations();
    const oldDue = `${addDays(day, 1)}T08:30:00Z`;
    const due = `${addDays(day, 2)}T09:30:00Z`;
    const body = { legalEntityId: org.id, outletId: a.id, isDelivery: true, address: "Учебный адрес", dueAt: oldDue, lines: [{ name: "Заказ для доставки", qtyMilli: 1000, priceKop: 120000 }] };
    const created = await owner.call("POST", "/orders", body);
    expect(created.status).toBe(201);
    const path = `/orders/${created.data.id}`;
    const upd = await owner.call("PATCH", path, { ...body, dueAt: due });
    expect(upd.status).toBe(200);
    expect(upd.data.delivery.scheduledAt).toBe(new Date(due).toISOString());
    expect((await owner.call("POST", `${path}/status`, { status: "CANCELLED", reason: "Гость передумал" })).data.delivery.status).toBe("CANCELLED");
    expect((await owner.call("POST", `${path}/status`, { status: "NEW" })).data.delivery.status).toBe("PLANNED");

    const sup = await db.supplier.create({ data: { name: `Проверка будущей цены ${Date.now()}` } });
    const itemName = `Мука для проверки даты цены ${Date.now()}`;
    for (const [validFrom, priceKop] of [[addDays(day, -1), 10000], [day, 11000], [addDays(day, 1), 9000]] as const) {
      expect((await owner.call("POST", `/suppliers/${sup.id}/prices`, { itemName, unit: "кг", priceKop, validFrom })).status).toBe(201);
    }
    const compare = await owner.call("GET", "/suppliers/compare");
    expect(compare.data.find((x: { itemName: string }) => x.itemName === itemName).offers).toEqual([expect.objectContaining({ priceKop: 11000 })]);
  });
});
