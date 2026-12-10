import { beforeAll, describe, expect, it } from "vitest";
import { ownerClient, terminalSeller, userClient, type Client } from "../support/api";
import { db } from "@/server/db";
import { hashPassword } from "@/server/auth/password";
import { computeBalances } from "@/server/services/ops/stock";
import { randomUUID } from "node:crypto";

let entityId: string;
let owner: Client;

const uid = () => randomUUID();

async function setup() {
  const tag = Math.random().toString(36).slice(2, 7);
  const outlet = await db.outlet.create({ data: { legalEntityId: entityId, name: `Касса-${tag}`, city: "Санкт-Петербург", status: "OPEN" } });
  const wh = await db.warehouse.create({ data: { legalEntityId: entityId, outletId: outlet.id, name: `Склад ${tag}` } });
  const cat = await db.productCategory.create({ data: { name: `Хлеб ${tag}` } });
  const bread = await db.product.create({ data: { name: `Багет ${tag}`, priceKop: BigInt(16000), categoryId: cat.id, barcode: `46000${Math.floor(Math.random() * 1e8)}`, outletIds: [outlet.id] } });
  const cheese = await db.product.create({ data: { name: `Сыр весовой ${tag}`, priceKop: BigInt(120000), unit: "кг", isWeighted: true, categoryId: cat.id, outletIds: [outlet.id] } });
  const item = await db.stockItem.create({ data: { name: `Багет ${tag} (готовая)`, kind: "FINISHED", unit: "шт", productId: bread.id, costKop: BigInt(5000) } });
  await db.stockMovement.create({ data: { legalEntityId: entityId, warehouseId: wh.id, itemId: item.id, type: "RECEIPT", qtyMilli: 20_000, date: new Date() } });
  return { outlet, wh, bread, cheese, item };
}

async function openShift(c: Client, outletId: string, cash = 500_000) {
  const r = await c.call("POST", "/pos/shifts", { outletId, openingCashKop: cash });
  expect(r.status).toBe(201);
  return r.data.shift;
}

async function manager(outletId: string, pin = "4826") {
  const m = await userClient("OUTLET_MANAGER", { entities: [entityId], outletId });
  await db.user.update({ where: { id: m.user.id }, data: { posPinHash: await hashPassword(pin) } });
  return { ...m, pin };
}

beforeAll(async () => {
  entityId = (await db.legalEntity.findFirstOrThrow()).id;
  owner = await ownerClient();
  await db.integrationState.deleteMany({ where: { key: "atol" } });
});

describe("касса: продажа, оплата и склад", () => {
  it("продажа наличными со сдачей: чек пробит эмулятором, продажа в аналитике, склад списан", async () => {
    const s = await setup();
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const clientId = uid();
    const r = await seller.c.call("POST", "/pos/receipts", {
      clientId, outletId: s.outlet.id, tenderedKop: 70_000,
      lines: [{ productId: s.bread.id, qtyMilli: 2000, priceKop: 16000 }, { productId: s.cheese.id, qtyMilli: 250, priceKop: 120000 }],
    });
    expect(r.status).toBe(201);
    const rec = r.data.receipt;
    expect(rec.totalKop).toBe(32000 + 30000);
    expect(rec.changeKop).toBe(8_000);
    expect(rec.status).toBe("FISCALIZED");
    expect(rec.fiscalDocNumber).toBeGreaterThan(0);
    expect(rec.fiscalSign).toMatch(/^\d{10}$/);
    expect(rec.fiscalMode).toBe("emulator");
    expect(r.data.task).toBeNull();
  });

  it("сдача считается, не хватает наличных — ошибка", async () => {
    const s = await setup();
    await openShift(owner, s.outlet.id);
    const bad = await owner.call("POST", "/pos/receipts", { clientId: uid(), outletId: s.outlet.id, tenderedKop: 10_000, lines: [{ productId: s.bread.id, qtyMilli: 1000, priceKop: 16000 }] });
    expect(bad.status).toBe(400);
    expect(bad.data.error.message).toContain("Не хватает наличных");
    const ok = await owner.call("POST", "/pos/receipts", { clientId: uid(), outletId: s.outlet.id, tenderedKop: 100_000, lines: [{ productId: s.bread.id, qtyMilli: 3000, priceKop: 16000 }] });
    expect(ok.data.receipt.changeKop).toBe(100_000 - 48_000);
    expect(ok.data.receipt.cashKop).toBe(48_000);
    const sale = await db.sale.findUniqueOrThrow({ where: { id: ok.data.receipt.saleId }, include: { lines: true } });
    expect(sale.source).toBe("POS");
    expect(Number(sale.totalKop)).toBe(48_000);
    expect(sale.paymentMethod).toBe("CASH");
    expect(Number(sale.lines[0].costKop)).toBe(15_000);
    const bal = await computeBalances([entityId], s.wh.id);
    expect(bal.find((b) => b.itemId === s.item.id)?.qtyMilli).toBe(17_000);
  });

  it("карта и смешанная оплата, повтор из офлайн-очереди не дублирует чек", async () => {
    const s = await setup();
    await openShift(owner, s.outlet.id);
    const clientId = uid();
    const body = { clientId, outletId: s.outlet.id, cardKop: 10_000, tenderedKop: 10_000, lines: [{ productId: s.bread.id, qtyMilli: 1000, priceKop: 16000 }], offline: true };
    const a = await owner.call("POST", "/pos/receipts", body);
    expect(a.status).toBe(201);
    expect(a.data.receipt.cardKop).toBe(10_000);
    expect(a.data.receipt.cashKop).toBe(6_000);
    expect(a.data.receipt.changeKop).toBe(4_000);
    const b = await owner.call("POST", "/pos/receipts", body);
    expect(b.data.duplicate).toBe(true);
    expect(b.data.receipt.id).toBe(a.data.receipt.id);
    expect(await db.posReceipt.count({ where: { clientId } })).toBe(1);
    const card = await owner.call("POST", "/pos/receipts", { clientId: uid(), outletId: s.outlet.id, cardKop: 16_000, lines: [{ productId: s.bread.id, qtyMilli: 1000, priceKop: 16000 }] });
    expect(card.data.receipt.cashKop).toBe(0);
    expect((await db.sale.findUniqueOrThrow({ where: { id: card.data.receipt.saleId } })).paymentMethod).toBe("CARD");
  });

  it("без открытой смены и при изменившейся цене продажа не проходит", async () => {
    const s = await setup();
    const noShift = await owner.call("POST", "/pos/receipts", { clientId: uid(), outletId: s.outlet.id, tenderedKop: 20_000, lines: [{ productId: s.bread.id, qtyMilli: 1000, priceKop: 16000 }] });
    expect(noShift.status).toBe(409);
    await openShift(owner, s.outlet.id);
    const price = await owner.call("POST", "/pos/receipts", { clientId: uid(), outletId: s.outlet.id, tenderedKop: 20_000, lines: [{ productId: s.bread.id, qtyMilli: 1000, priceKop: 15000 }] });
    expect(price.status).toBe(409);
    const frac = await owner.call("POST", "/pos/receipts", { clientId: uid(), outletId: s.outlet.id, tenderedKop: 20_000, lines: [{ productId: s.bread.id, qtyMilli: 500, priceKop: 16000 }] });
    expect(frac.status).toBe(400);
    expect((await owner.call("POST", "/pos/shifts", { outletId: s.outlet.id })).status).toBe(409);
  });

  it("скидка выше лимита требует PIN управляющего", async () => {
    const s = await setup();
    const seller = await terminalSeller(s.outlet.id);
    const m = await manager(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const base = { outletId: s.outlet.id, tenderedKop: 100_000, lines: [{ productId: s.bread.id, qtyMilli: 5000, priceKop: 16000 }] };
    const small = await seller.c.call("POST", "/pos/receipts", { ...base, clientId: uid(), discountBp: 500 });
    expect(small.status).toBe(201);
    expect(small.data.receipt.discountKop).toBe(4000);
    const big = await seller.c.call("POST", "/pos/receipts", { ...base, clientId: uid(), discountBp: 3000 });
    expect(big.status).toBe(403);
    expect(big.data.error.code).toBe("approval_required");
    const wrong = await seller.c.call("POST", "/pos/receipts", { ...base, clientId: uid(), discountBp: 3000, approval: { userId: m.user.id, pin: "1357" } });
    expect(wrong.status).toBe(400);
    const ok = await seller.c.call("POST", "/pos/receipts", { ...base, clientId: uid(), discountBp: 3000, approval: { userId: m.user.id, pin: m.pin } });
    expect(ok.status).toBe(201);
    expect(ok.data.receipt.approvedById).toBe(m.user.id);
    expect(ok.data.receipt.totalKop).toBe(56_000);
  });
});

describe("касса: возвраты и аннулирование", () => {
  it("частичный возврат: нужен управляющий, деньги — тем же способом, товар на склад, продажа-возврат в аналитике", async () => {
    const s = await setup();
    const seller = await terminalSeller(s.outlet.id);
    const m = await manager(s.outlet.id, "7391");
    await openShift(seller.c, s.outlet.id);
    const sale = await seller.c.call("POST", "/pos/receipts", { clientId: uid(), outletId: s.outlet.id, cardKop: 20_000, tenderedKop: 12_000, lines: [{ productId: s.bread.id, qtyMilli: 2000, priceKop: 16000 }] });
    const rec = sale.data.receipt;
    const lineId = rec.lines[0].id;
    const denied = await seller.c.call("POST", `/pos/receipts/${rec.id}/refund`, { clientId: uid(), lines: [{ lineId, qtyMilli: 1000 }] });
    expect(denied.status).toBe(403);
    const ref = await seller.c.call("POST", `/pos/receipts/${rec.id}/refund`, { clientId: uid(), lines: [{ lineId, qtyMilli: 1000 }], approval: { userId: m.user.id, pin: m.pin }, reason: "Чёрствый" });
    expect(ref.status).toBe(201);
    expect(ref.data.receipt.type).toBe("REFUND");
    expect(ref.data.receipt.totalKop).toBe(16_000);
    expect(ref.data.receipt.cardKop).toBe(16_000);
    expect(ref.data.receipt.status).toBe("FISCALIZED");
    const again = await m.c.call("POST", `/pos/receipts/${rec.id}/refund`, { clientId: uid(), lines: [{ lineId, qtyMilli: 2000 }] });
    expect(again.status).toBe(400);
    const rest = await m.c.call("POST", `/pos/receipts/${rec.id}/refund`, { clientId: uid(), lines: [{ lineId, qtyMilli: 1000 }] });
    expect(rest.status).toBe(201);
    expect(rest.data.receipt.cardKop).toBe(4_000);
    expect(rest.data.receipt.cashKop).toBe(12_000);
    const bal = await computeBalances([entityId], s.wh.id);
    expect(bal.find((b) => b.itemId === s.item.id)?.qtyMilli).toBe(20_000);
    const ret = await db.sale.findUniqueOrThrow({ where: { id: ref.data.receipt.saleId } });
    expect(ret.isReturn).toBe(true);
    const full = await m.c.call("GET", `/pos/receipts/${rec.id}`);
    expect(full.data.lines[0].refundedQtyMilli).toBe(2000);
  });

  it("аннулирование непробитого чека отменяет продажу и списание; пробитый можно только вернуть", async () => {
    const s = await setup();
    const m = await manager(s.outlet.id, "5072");
    await openShift(m.c, s.outlet.id);
    const sale = await m.c.call("POST", "/pos/receipts", { clientId: uid(), outletId: s.outlet.id, tenderedKop: 16_000, lines: [{ productId: s.bread.id, qtyMilli: 1000, priceKop: 16000 }] });
    expect((await m.c.call("POST", `/pos/receipts/${sale.data.receipt.id}/cancel`, { reason: "Ошибка кассира" })).status).toBe(409);
    await db.posReceipt.update({ where: { id: sale.data.receipt.id }, data: { status: "FAILED", fiscalError: "Нет бумаги" } });
    const c = await m.c.call("POST", `/pos/receipts/${sale.data.receipt.id}/cancel`, { reason: "Ошибка кассира" });
    expect(c.status).toBe(200);
    expect(c.data.status).toBe("CANCELLED");
    expect(await db.sale.findUnique({ where: { id: sale.data.receipt.saleId } })).toBeNull();
    expect(await db.stockMovement.count({ where: { posReceiptId: sale.data.receipt.id } })).toBe(0);
  });
});

describe("касса: смена, X и Z-отчёт", () => {
  it("внесение, изъятие и итоги Z-отчёта сходятся с чеками", async () => {
    const s = await setup();
    const m = await manager(s.outlet.id, "6184");
    const sh = await openShift(m.c, s.outlet.id, 300_000);
    expect(sh.openFiscalStatus).toBe("DONE");
    const p = (b: object) => m.c.call("POST", "/pos/receipts", { clientId: uid(), outletId: s.outlet.id, ...b });
    const a = await p({ tenderedKop: 50_000, lines: [{ productId: s.bread.id, qtyMilli: 2000, priceKop: 16000 }] }); // 320 ₽ нал
    await p({ cardKop: 30_000, lines: [{ productId: s.cheese.id, qtyMilli: 250, priceKop: 120000 }] }); // 300 ₽ карта
    await m.c.call("POST", `/pos/receipts/${a.data.receipt.id}/refund`, { clientId: uid(), lines: [{ lineId: a.data.receipt.lines[0].id, qtyMilli: 1000 }] }); // −160 ₽ нал
    expect((await m.c.call("POST", `/pos/shifts/${sh.id}/cash`, { type: "CASH_IN", amountKop: 100_000, reason: "Размен" })).status).toBe(201);
    expect((await m.c.call("POST", `/pos/shifts/${sh.id}/cash`, { type: "CASH_OUT", amountKop: 50_000_000 })).status).toBe(400);
    expect((await m.c.call("POST", `/pos/shifts/${sh.id}/cash`, { type: "CASH_OUT", amountKop: 200_000, reason: "Инкассация" })).status).toBe(201);
    const x = await m.c.call("POST", `/pos/shifts/${sh.id}/x`);
    expect(x.status).toBe(200);
    expect(x.data.report.totals.salesKop).toBe(62_000);
    const z = await m.c.call("POST", `/pos/shifts/${sh.id}/close`, { countedCashKop: 216_000 });
    expect(z.status).toBe(200);
    const t = z.data.shift.zReport;
    expect(t.salesCount).toBe(2);
    expect(t.salesKop).toBe(62_000);
    expect(t.salesCashKop).toBe(32_000);
    expect(t.salesCardKop).toBe(30_000);
    expect(t.refundsKop).toBe(16_000);
    expect(t.netKop).toBe(46_000);
    expect(t.expectedCashKop).toBe(300_000 + 32_000 - 16_000 + 100_000 - 200_000);
    expect(t.diffKop).toBe(0);
    expect(z.data.shift.status).toBe("CLOSED");
    expect((await m.c.call("POST", `/pos/shifts/${sh.id}/close`, {})).status).toBe(409);
    const next = await openShift(m.c, s.outlet.id);
    expect(next.number).toBe(sh.number + 1);
  });

  it("смену с непробитым чеком закрыть нельзя", async () => {
    const s = await setup();
    const sh = await openShift(owner, s.outlet.id);
    const r = await owner.call("POST", "/pos/receipts", { clientId: uid(), outletId: s.outlet.id, cardKop: 16_000, lines: [{ productId: s.bread.id, qtyMilli: 1000, priceKop: 16000 }] });
    await db.posReceipt.update({ where: { id: r.data.receipt.id }, data: { status: "FAILED" } });
    expect((await owner.call("POST", `/pos/shifts/${sh.id}/close`, {})).status).toBe(409);
    const retry = await owner.call("POST", `/pos/receipts/${r.data.receipt.id}/retry`);
    expect(retry.data.receipt.status).toBe("FISCALIZED");
    expect((await owner.call("POST", `/pos/shifts/${sh.id}/close`, {})).status).toBe(200);
  });
});

describe("касса: доступ, PIN и режим ККТ на кассовом ПК", () => {
  it("пекарь и курьер не работают на кассе; продавец не меняет настройки ККТ", async () => {
    const s = await setup();
    for (const role of ["BAKER", "COURIER", "ACCOUNTANT"] as const) {
      const u = await userClient(role, { entities: [entityId] });
      expect((await u.c.call("GET", `/pos/bootstrap?outletId=${s.outlet.id}`)).status).toBe(403);
      expect((await u.c.call("POST", "/pos/shifts", { outletId: s.outlet.id })).status).toBe(403);
    }
    const seller = await userClient("SELLER", { entities: [entityId], outletId: s.outlet.id });
    // В обычном кабинете продавцу касса недоступна — только на кассовом компьютере по PIN.
    expect((await seller.c.call("GET", `/pos/bootstrap?outletId=${s.outlet.id}`)).status).toBe(403);
    const atTerminal = await terminalSeller(s.outlet.id);
    expect((await atTerminal.c.call("GET", `/pos/bootstrap?outletId=${s.outlet.id}`)).status).toBe(200);
    expect((await atTerminal.c.call("PATCH", "/pos/settings", { mode: "browser", baseUrl: "http://127.0.0.1:16732", taxationType: "usnIncome", vat: "none", ffd: "1.2", maxDiscountPercent: 10 })).status).toBe(403);
    expect((await seller.c.call("PATCH", "/pos/settings", { mode: "browser", baseUrl: "http://127.0.0.1:16732", taxationType: "usnIncome", vat: "none", ffd: "1.2", maxDiscountPercent: 10 })).status).toBe(403);
    const other = await userClient("SELLER", { entities: [] });
    expect((await other.c.call("GET", `/pos/catalog?outletId=${s.outlet.id}`)).status).toBe(403);
  });

  it("умная касса: у продавца только личные итоги смены, без цифр точки; чужая точка недоступна", async () => {
    const s = await setup();
    await db.integrationState.deleteMany({ where: { key: "atol" } });
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    for (let i = 0; i < 3; i++) {
      const r = await seller.c.call("POST", "/pos/receipts", { clientId: uid(), outletId: s.outlet.id, tenderedKop: 16_000, lines: [{ productId: s.bread.id, qtyMilli: 1000, priceKop: 16000 }] });
      expect(r.status).toBe(201);
    }
    const r = await seller.c.call("GET", `/pos/insights?outletId=${s.outlet.id}`);
    expect(r.status).toBe(200);
    expect(r.data.scope).toBe("personal");
    expect(r.data.outlet).toBeUndefined();
    expect(r.data.revenue).toBeUndefined();
    expect(r.data.mine.shiftKop).toBe(48_000);
    expect(r.data.mine.shiftReceipts).toBe(3);
    expect(r.data.mine.shiftAverageKop).toBe(16_000);
    expect(r.data.mine.todayKop).toBe(48_000);
    expect(r.data.mine.weekKop).toBeGreaterThanOrEqual(48_000);
    expect(r.data.mine.targetKop).toBeGreaterThan(0);
    expect(Array.isArray(r.data.popular)).toBe(true);
    expect(Array.isArray(r.data.low)).toBe(true);
    const other = await userClient("SELLER", { entities: [] });
    expect((await other.c.call("GET", `/pos/insights?outletId=${s.outlet.id}`)).status).toBe(403);
    const baker = await userClient("BAKER", { entities: [entityId] });
    expect((await baker.c.call("GET", `/pos/insights?outletId=${s.outlet.id}`)).status).toBe(403);
  });

  it("умная касса: после закрытия и новой смены личный счёт обнуляется, цель на день сохраняет продажи за день", async () => {
    const s = await setup();
    const seller = await terminalSeller(s.outlet.id);
    const first = await openShift(seller.c, s.outlet.id);
    const sale = await seller.c.call("POST", "/pos/receipts", { clientId: uid(), outletId: s.outlet.id, tenderedKop: 16_000, lines: [{ productId: s.bread.id, qtyMilli: 1000, priceKop: 16000 }] });
    expect(sale.status).toBe(201);
    const before = await seller.c.call("GET", `/pos/insights?outletId=${s.outlet.id}`);
    expect(before.data.mine.shiftKop).toBe(16_000);
    expect(before.data.mine.todayKop).toBe(16_000);
    expect((await seller.c.call("POST", `/pos/shifts/${first.id}/close`, { countedCashKop: 516_000 })).status).toBe(200);
    // После Z-отчёта сессия кассира сбрасывается — входим снова на ту же кассу.
    expect((await seller.c.call("POST", "/terminal/login", { userId: seller.user.id, pin: "4826" })).status).toBe(200);
    const second = await openShift(seller.c, s.outlet.id);
    const after = await seller.c.call("GET", `/pos/insights?outletId=${s.outlet.id}`);
    expect(after.data.scope).toBe("personal");
    expect(after.data.outlet).toBeUndefined();
    expect(after.data.mine.shiftId).toBe(second.id);
    expect(after.data.mine.shiftKop).toBe(0);
    expect(after.data.mine.shiftReceipts).toBe(0);
    expect(after.data.mine.todayKop).toBe(16_000);
    const again = await seller.c.call("POST", "/pos/receipts", { clientId: uid(), outletId: s.outlet.id, tenderedKop: 32_000, lines: [{ productId: s.bread.id, qtyMilli: 2000, priceKop: 16000 }] });
    expect(again.status).toBe(201);
    const live = await seller.c.call("GET", `/pos/insights?outletId=${s.outlet.id}`);
    expect(live.data.mine.shiftKop).toBe(32_000);
    expect(live.data.mine.shiftReceipts).toBe(1);
    expect(live.data.mine.todayKop).toBe(48_000);
    expect((await seller.c.call("POST", `/pos/shifts/${second.id}/close`, { countedCashKop: 548_000 })).status).toBe(200);
  });

  it("умная касса: продавец видит только свои чеки смены, руководитель — итоги точки и свои", async () => {
    const s = await setup();
    const a = await terminalSeller(s.outlet.id);
    const b = await terminalSeller(s.outlet.id);
    const sh = await openShift(a.c, s.outlet.id);
    expect((await a.c.call("POST", "/pos/receipts", { clientId: uid(), outletId: s.outlet.id, tenderedKop: 32_000, lines: [{ productId: s.bread.id, qtyMilli: 2000, priceKop: 16000 }] })).status).toBe(201);
    expect((await b.c.call("POST", "/pos/receipts", { clientId: uid(), outletId: s.outlet.id, cardKop: 16_000, lines: [{ productId: s.bread.id, qtyMilli: 1000, priceKop: 16000 }] })).status).toBe(201);
    const ia = await a.c.call("GET", `/pos/insights?outletId=${s.outlet.id}`);
    const ib = await b.c.call("GET", `/pos/insights?outletId=${s.outlet.id}`);
    expect(ia.data.scope).toBe("personal");
    expect(ia.data.outlet).toBeUndefined();
    expect(ia.data.mine.shiftKop).toBe(32_000);
    expect(ia.data.mine.shiftReceipts).toBe(1);
    expect(ib.data.outlet).toBeUndefined();
    expect(ib.data.mine.shiftKop).toBe(16_000);
    expect(ib.data.mine.shiftReceipts).toBe(1);
    const mgr = await manager(s.outlet.id);
    const im = await mgr.c.call("GET", `/pos/insights?outletId=${s.outlet.id}`);
    expect(im.status).toBe(200);
    expect(im.data.scope).toBe("outlet");
    expect(im.data.outlet.todayKop).toBe(48_000);
    expect(im.data.outlet.receiptsToday).toBe(2);
    expect(im.data.outlet.averageKop).toBe(24_000);
    expect(im.data.outlet.weekKop).toBeGreaterThanOrEqual(48_000);
    expect(im.data.outlet.targetAuto).toBe(true);
    expect(im.data.mine.shiftKop).toBe(0);
    expect(im.data.mine.shiftReceipts).toBe(0);
    const own = await owner.call("GET", `/pos/insights?outletId=${s.outlet.id}`);
    expect(own.data.scope).toBe("outlet");
    expect(own.data.outlet.todayKop).toBe(48_000);
    expect(own.data.mine.shiftKop).toBe(0);
    // Смена через полночь: чек вчерашнего soldAt всё равно в итогах этой смены, не «сегодня».
    const old = await a.c.call("POST", "/pos/receipts", { clientId: uid(), outletId: s.outlet.id, tenderedKop: 16_000, lines: [{ productId: s.bread.id, qtyMilli: 1000, priceKop: 16000 }] });
    expect(old.status).toBe(201);
    const yesterday = new Date(Date.now() - 24 * 3600_000);
    await db.posReceipt.update({ where: { id: old.data.receipt.id }, data: { soldAt: yesterday } });
    if (old.data.receipt.saleId) await db.sale.update({ where: { id: old.data.receipt.saleId }, data: { soldAt: yesterday } });
    const cross = await a.c.call("GET", `/pos/insights?outletId=${s.outlet.id}`);
    expect(cross.data.mine.shiftKop).toBe(32_000 + 16_000);
    expect(cross.data.mine.shiftReceipts).toBe(2);
    expect(cross.data.mine.todayKop).toBe(32_000);
    expect((await a.c.call("POST", `/pos/shifts/${sh.id}/close`, { countedCashKop: 580_000 })).status).toBe(200);
  });

  it("умная касса: смена кассира по PIN переключает личные цифры; продавец не получает итоги точки", async () => {
    const s = await setup();
    const mgr = await manager(s.outlet.id);
    const seller = await userClient("SELLER", { entities: [entityId], outletId: s.outlet.id });
    expect((await seller.c.call("POST", "/pos/pin", { pin: "2580" })).status).toBe(200);
    const sh = await openShift(mgr.c, s.outlet.id);
    expect((await mgr.c.call("POST", "/pos/receipts", { clientId: uid(), outletId: s.outlet.id, tenderedKop: 16_000, lines: [{ productId: s.bread.id, qtyMilli: 1000, priceKop: 16000 }] })).status).toBe(201);
    const asMgr = await mgr.c.call("GET", `/pos/insights?outletId=${s.outlet.id}`);
    expect(asMgr.data.scope).toBe("outlet");
    expect(asMgr.data.outlet.todayKop).toBe(16_000);
    expect(asMgr.data.mine.shiftKop).toBe(16_000);
    expect((await mgr.c.call("POST", "/pos/cashier", { outletId: s.outlet.id, userId: seller.user.id, pin: "2580" })).status).toBe(200);
    const asSeller = await mgr.c.call("GET", `/pos/insights?outletId=${s.outlet.id}`);
    expect(asSeller.data.scope).toBe("personal");
    expect(asSeller.data.outlet).toBeUndefined();
    expect(asSeller.data.mine.shiftKop).toBe(0);
    expect((await mgr.c.call("POST", "/pos/receipts", { clientId: uid(), outletId: s.outlet.id, cardKop: 32_000, lines: [{ productId: s.bread.id, qtyMilli: 2000, priceKop: 16000 }] })).status).toBe(201);
    const after = await mgr.c.call("GET", `/pos/insights?outletId=${s.outlet.id}`);
    expect(after.data.outlet).toBeUndefined();
    expect(after.data.mine.shiftKop).toBe(32_000);
    expect(after.data.mine.shiftReceipts).toBe(1);
    expect((await mgr.c.call("POST", `/pos/shifts/${sh.id}/close`, { countedCashKop: 516_000 })).status).toBe(200);
  });

  it("быстрая смена кассира по PIN: чек записывается на вошедшего кассира", async () => {
    const s = await setup();
    const terminal = await userClient("OUTLET_MANAGER", { entities: [entityId], outletId: s.outlet.id });
    const second = await userClient("SELLER", { entities: [entityId], outletId: s.outlet.id });
    expect((await second.c.call("POST", "/pos/pin", { pin: "1111" })).status).toBe(400);
    expect((await second.c.call("POST", "/pos/pin", { pin: "2580" })).status).toBe(200);
    const list = await terminal.c.call("GET", `/pos/cashiers?outletId=${s.outlet.id}`);
    expect(list.data.some((c: { id: string }) => c.id === second.user.id)).toBe(true);
    expect((await terminal.c.call("POST", "/pos/cashier", { outletId: s.outlet.id, userId: second.user.id, pin: "0000" })).status).toBe(400);
    const sessionCookie = terminal.c.cookie;
    const login = await terminal.c.call("POST", "/pos/cashier", { outletId: s.outlet.id, userId: second.user.id, pin: "2580" });
    expect(login.status).toBe(200);
    const cashierCookie = login.res.headers.get("set-cookie")!.split(";")[0];
    terminal.c.cookie = `${sessionCookie}; ${cashierCookie}`;
    await openShift(terminal.c, s.outlet.id);
    const r = await terminal.c.call("POST", "/pos/receipts", { clientId: uid(), outletId: s.outlet.id, cardKop: 16_000, lines: [{ productId: s.bread.id, qtyMilli: 1000, priceKop: 16000 }] });
    expect(r.data.receipt.cashierId).toBe(second.user.id);
    // Чужая cookie кассира не действует в другой сессии.
    const stranger = await userClient("OUTLET_MANAGER", { entities: [entityId], outletId: s.outlet.id });
    stranger.c.cookie = `${stranger.c.cookie}; ${cashierCookie}`;
    const boot = await stranger.c.call("GET", `/pos/bootstrap?outletId=${s.outlet.id}`);
    expect(boot.data.cashier.id).toBe(stranger.user.id);
    expect(boot.data.cashierAuthenticated).toBe(false);
  });

  it("вход по PIN сохраняется при повторном открытии кассы, закрытие смены сбрасывает сессию кассира", async () => {
    const s = await setup();
    const terminal = await userClient("OUTLET_MANAGER", { entities: [entityId], outletId: s.outlet.id });
    const cashier = await userClient("SELLER", { entities: [entityId], outletId: s.outlet.id });
    expect((await cashier.c.call("POST", "/pos/pin", { pin: "2580" })).status).toBe(200);
    const sessionCookie = terminal.c.cookie;
    const before = await terminal.c.call("GET", `/pos/bootstrap?outletId=${s.outlet.id}`);
    expect(before.status).toBe(200);
    expect(before.data.cashierAuthenticated).toBe(false);
    expect(before.data.cashier.id).toBe(terminal.user.id);

    const login = await terminal.c.call("POST", "/pos/cashier", { outletId: s.outlet.id, userId: cashier.user.id, pin: "2580" });
    expect(login.status).toBe(200);
    const cashierCookie = login.res.headers.get("set-cookie")!.split(";")[0];
    terminal.c.cookie = `${sessionCookie}; ${cashierCookie}`;

    const authed = await terminal.c.call("GET", `/pos/bootstrap?outletId=${s.outlet.id}`);
    expect(authed.data.cashierAuthenticated).toBe(true);
    expect(authed.data.cashier.id).toBe(cashier.user.id);
    const again = await terminal.c.call("GET", `/pos/bootstrap?outletId=${s.outlet.id}`);
    expect(again.data.cashierAuthenticated).toBe(true);
    expect(again.data.cashier.id).toBe(cashier.user.id);

    const sh = await openShift(terminal.c, s.outlet.id);
    const closed = await terminal.c.call("POST", `/pos/shifts/${sh.id}/close`, { countedCashKop: 500_000 });
    expect(closed.status).toBe(200);
    const setCookie = closed.res.headers.get("set-cookie") ?? "";
    expect(setCookie).toMatch(/hos_pos_cashier=/);
    expect(setCookie).toMatch(/Max-Age=0/i);

    const after = await terminal.c.call("GET", `/pos/bootstrap?outletId=${s.outlet.id}`);
    expect(after.data.cashierAuthenticated).toBe(false);
    expect(after.data.shift).toBeNull();
  });

  it("режим «ККТ на кассовом ПК»: сервер возвращает задание АТОЛ, касса присылает результат", async () => {
    const s = await setup();
    try {
      expect((await owner.call("PATCH", "/pos/settings", { mode: "browser", baseUrl: "http://127.0.0.1:16732", taxationType: "usnIncome", vat: "none", ffd: "1.2", maxDiscountPercent: 10 })).status).toBe(200);
      const open = await owner.call("POST", "/pos/shifts", { outletId: s.outlet.id, openingCashKop: 0 });
      expect(open.data.task.kind).toBe("openShift");
      expect(open.data.shift.openFiscalStatus).toBe("PENDING");
      await owner.call("POST", `/pos/fiscal/shift-open/${open.data.shift.id}`, { ok: true, result: { docNumber: 1, sign: null, receiptNumber: null, shiftNumber: 17, fnNumber: null, regNumber: null, at: null, fnsUrl: null, emulated: false } });
      const r = await owner.call("POST", "/pos/receipts", { clientId: uid(), outletId: s.outlet.id, tenderedKop: 20_000, customerContact: "8 (921) 000-11-22", lines: [{ productId: s.bread.id, qtyMilli: 1000, priceKop: 16000 }] });
      expect(r.data.receipt.status).toBe("PENDING");
      expect(r.data.receipt.customerContact).toBe("+79210001122");
      expect(r.data.task.kind).toBe("sell");
      expect(r.data.task.receipt.tenderedKop).toBe(20_000);
      const ack = await owner.call("POST", `/pos/fiscal/receipt/${r.data.receipt.id}`, { ok: true, result: { docNumber: 345, sign: "1234567890", receiptNumber: 3, shiftNumber: 17, fnNumber: "7281440500000000", regNumber: "0000000001000000", at: new Date().toISOString(), fnsUrl: "www.nalog.gov.ru", emulated: false } });
      expect(ack.data.status).toBe("FISCALIZED");
      expect(ack.data.fiscalDocNumber).toBe(345);
      const fail = await owner.call("POST", "/pos/receipts", { clientId: uid(), outletId: s.outlet.id, cardKop: 16_000, lines: [{ productId: s.bread.id, qtyMilli: 1000, priceKop: 16000 }] });
      const nack = await owner.call("POST", `/pos/fiscal/receipt/${fail.data.receipt.id}`, { ok: false, error: "Нет бумаги" });
      expect(nack.data.status).toBe("FAILED");
      const retry = await owner.call("POST", `/pos/receipts/${fail.data.receipt.id}/retry`);
      expect(retry.data.task.id).not.toBe(r.data.task.id);
    } finally {
      await db.integrationState.deleteMany({ where: { key: "atol" } });
    }
  });
});

describe("QA11-BUG-2: касса в кабинете на новой точке не упирается в тупик «Кто за кассой?»", () => {
  it("bootstrap объясняет, почему закрыто, и что может текущий пользователь; после своего PIN он входит на кассу", async () => {
    const tag = Math.random().toString(36).slice(2, 7);
    const outlet = await db.outlet.create({ data: { legalEntityId: entityId, name: `Новая-${tag}`, city: "Москва", status: "OPEN" } });
    const m = await userClient("OUTLET_MANAGER", { entities: [entityId], outletId: outlet.id });
    const boot0 = await m.c.call("GET", `/pos/bootstrap?outletId=${outlet.id}`);
    expect(boot0.status).toBe(200);
    expect(boot0.data.cashierAuthenticated).toBe(false);
    expect(boot0.data.cashiers).toEqual([]);
    expect(boot0.data.gate).toEqual({ code: "no_cashiers_with_pin", selfCanCashier: true, selfHasPin: false, canSetOwnPin: true, canAssignPins: false });

    expect((await m.c.call("POST", "/pos/pin", { pin: "529614" })).status).toBe(200);
    const boot1 = await m.c.call("GET", `/pos/bootstrap?outletId=${outlet.id}`);
    expect(boot1.data.gate).toMatchObject({ code: "pick_cashier", selfHasPin: true });
    expect(boot1.data.cashiers.map((c: { id: string }) => c.id)).toEqual([m.user.id]);

    expect((await m.c.call("POST", "/pos/cashier", { outletId: outlet.id, userId: m.user.id, pin: "529614" })).status).toBe(200);
    const boot2 = await m.c.call("GET", `/pos/bootstrap?outletId=${outlet.id}`);
    expect(boot2.data.cashierAuthenticated).toBe(true);
    expect(boot2.data.gate).toBeNull();
  });

  it("собственнику в подсказке доступны свой PIN и назначение PIN сотрудникам", async () => {
    const tag = Math.random().toString(36).slice(2, 7);
    const a = await db.outlet.create({ data: { legalEntityId: entityId, name: `А-${tag}`, city: "Москва", status: "OPEN" } });
    const owner2 = await ownerClient();
    const boot = await owner2.call("GET", `/pos/bootstrap?outletId=${a.id}`);
    expect(boot.status).toBe(200);
    expect(boot.data.gate.canAssignPins).toBe(true);
    expect(boot.data.gate.canSetOwnPin).toBe(true);
  });
});
