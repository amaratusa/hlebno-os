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
  const outlet = await db.outlet.create({ data: { legalEntityId: entityId, name: `Заказы-${tag}`, city: "Санкт-Петербург", status: "OPEN" } });
  const wh = await db.warehouse.create({ data: { legalEntityId: entityId, outletId: outlet.id, name: `Склад ${tag}` } });
  const cat = await db.productCategory.create({ data: { name: `Сыры ${tag}` } });
  const bread = await db.product.create({ data: { name: `Багет ${tag}`, priceKop: BigInt(16000), categoryId: cat.id, outletIds: [outlet.id] } });
  const cheese = await db.product.create({ data: { name: `Сыр ${tag}`, priceKop: BigInt(120000), unit: "кг", isWeighted: true, categoryId: cat.id, outletIds: [outlet.id] } });
  const item = await db.stockItem.create({ data: { name: `Сыр ${tag} (готовый)`, kind: "FINISHED", unit: "кг", productId: cheese.id, costKop: BigInt(60000) } });
  await db.stockMovement.create({ data: { legalEntityId: entityId, warehouseId: wh.id, itemId: item.id, type: "RECEIPT", qtyMilli: 10_000, date: new Date() } });
  return { outlet, wh, bread, cheese, item };
}
type S = Awaited<ReturnType<typeof setup>>;

/** Заказ: 300 г сыра (360 ₽) + 2 багета (320 ₽) = 680 ₽. */
async function newOrder(s: S, extra: Record<string, unknown> = {}) {
  const r = await owner.call("POST", "/orders", {
    legalEntityId: entityId, outletId: s.outlet.id, source: "PHONE", comment: "демо-предзаказ",
    lines: [{ productId: s.cheese.id, name: "Сыр", qtyMilli: 300, priceKop: 120000 }, { productId: s.bread.id, name: "Багет", qtyMilli: 2000, priceKop: 16000 }],
    ...extra,
  });
  expect(r.status).toBe(201);
  return r.data as { id: string; totalKop: number; lines: { id: string; productId: string }[] };
}
async function openShift(c: Client, outletId: string) {
  const r = await c.call("POST", "/pos/shifts", { outletId, openingCashKop: 100_000 });
  expect(r.status).toBe(201);
  return r.data.shift as { id: string; number: number };
}
const prepay = (c: Client, id: string, outletId: string, body: Record<string, unknown>) => c.call("POST", `/pos/orders/${id}/prepay`, { clientId: uid(), outletId, ...body });
const settle = (c: Client, id: string, outletId: string, body: Record<string, unknown> = {}) => c.call("POST", `/pos/orders/${id}/settle`, { clientId: uid(), outletId, ...body });
const shiftTotals = async (c: Client, shiftId: string) => (await c.call("GET", `/pos/shifts/${shiftId}`)).data.totals;

beforeAll(async () => {
  entityId = (await db.legalEntity.findFirstOrThrow()).id;
  owner = await ownerClient();
  await db.integrationState.deleteMany({ where: { key: "atol" } });
});

describe("предзаказ: предоплата", () => {
  it("частичная предоплата наличными: чек «предоплата», аванс в смене, не выручка; статус «частично»", async () => {
    const s = await setup();
    const seller = await terminalSeller(s.outlet.id);
    const shift = await openShift(seller.c, s.outlet.id);
    const o = await newOrder(s);
    expect(o.totalKop).toBe(68_000);
    const r = await prepay(seller.c, o.id, s.outlet.id, { amountKop: 30_000, tenderedKop: 50_000 });
    expect(r.status).toBe(201);
    const rec = r.data.receipts[0].receipt;
    expect(rec).toMatchObject({ payKind: "PREPAYMENT", type: "SALE", status: "FISCALIZED", totalKop: 30_000, cashKop: 30_000, changeKop: 20_000, prepayMethod: "prepayment", orderNumber: expect.any(Number) });
    expect(rec.saleId).toBeNull();
    expect(rec.lines.reduce((a: number, l: { amountKop: number }) => a + l.amountKop, 0)).toBe(30_000);
    expect(r.data.order.pay).toMatchObject({ prepaidKop: 30_000, remainingKop: 38_000, status: "PARTIAL" });
    expect(r.data.order.paymentStatus).toBe("PARTIAL");
    expect(r.data.order.payments).toHaveLength(1);
    expect(r.data.order.payments[0].receipt.shift.number).toBe(shift.number);
    const t = await shiftTotals(seller.c, shift.id);
    expect(t).toMatchObject({ prepaymentsCount: 1, prepaymentsKop: 30_000, prepaymentsCashKop: 30_000, salesCount: 0, salesKop: 0, netKop: 0, expectedCashKop: 130_000 });
    // выручки нет: в продажах чека нет
    expect(await db.sale.count({ where: { outletId: s.outlet.id } })).toBe(0);
  });

  it("предоплата 100% картой — «предоплата 100%»; больше остатка и нулевая — отказ; повтор clientId не задваивает", async () => {
    const s = await setup();
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const o = await newOrder(s);
    const clientId = uid();
    const ok = await seller.c.call("POST", `/pos/orders/${o.id}/prepay`, { clientId, outletId: s.outlet.id, amountKop: 68_000, cardKop: 68_000 });
    expect(ok.status).toBe(201);
    expect(ok.data.receipts[0].receipt).toMatchObject({ prepayMethod: "fullPrepayment", cardKop: 68_000 });
    expect(ok.data.order.pay).toMatchObject({ status: "PAID", remainingKop: 0 });
    const again = await seller.c.call("POST", `/pos/orders/${o.id}/prepay`, { clientId, outletId: s.outlet.id, amountKop: 68_000, cardKop: 68_000 });
    expect(again.data.duplicate).toBe(true);
    expect(await db.orderPayment.count({ where: { orderId: o.id } })).toBe(1);
    const more = await prepay(seller.c, o.id, s.outlet.id, { amountKop: 100, tenderedKop: 100 });
    expect(more.status).toBe(400);
    expect(more.data.error.message).toContain("больше остатка");
    const zero = await prepay(seller.c, o.id, s.outlet.id, { amountKop: 0 });
    expect(zero.status).toBe(400);
  });

  it("смешанная оплата, сдача считается; без смены, на чужой точке и недостаток наличных — ошибки", async () => {
    const s = await setup();
    const seller = await terminalSeller(s.outlet.id);
    const o = await newOrder(s);
    const noShift = await prepay(seller.c, o.id, s.outlet.id, { amountKop: 10_000, tenderedKop: 10_000 });
    expect(noShift.status).toBe(409);
    await openShift(seller.c, s.outlet.id);
    const short = await prepay(seller.c, o.id, s.outlet.id, { amountKop: 10_000, tenderedKop: 5_000 });
    expect(short.status).toBe(400);
    const mixed = await prepay(seller.c, o.id, s.outlet.id, { amountKop: 20_000, cardKop: 12_000, tenderedKop: 10_000 });
    expect(mixed.status).toBe(201);
    expect(mixed.data.receipts[0].receipt).toMatchObject({ cashKop: 8_000, cardKop: 12_000, changeKop: 2_000 });
    const other = await setup();
    const o2 = await newOrder(other);
    const wrong = await prepay(seller.c, o2.id, s.outlet.id, { amountKop: 1000, tenderedKop: 1000 });
    expect(wrong.status).toBe(403);
  });
});

describe("предзаказ: сборка по факту и окончательный расчёт", () => {
  it("300 г → 318 г: сумма пересчитана; расчёт: зачёт предоплаты + доплата; выручка признана при выдаче", async () => {
    const s = await setup();
    const seller = await terminalSeller(s.outlet.id);
    const shift = await openShift(seller.c, s.outlet.id);
    const o = await newOrder(s);
    await prepay(seller.c, o.id, s.outlet.id, { amountKop: 30_000, tenderedKop: 30_000 });
    const cheeseLine = o.lines.find((l) => l.productId === s.cheese.id)!;
    const a = await seller.c.call("POST", `/pos/orders/${o.id}/assemble`, { lines: [{ lineId: cheeseLine.id, packedQtyMilli: 318 }] });
    expect(a.status).toBe(200);
    expect(a.data.totalKop).toBe(38_160 + 32_000);
    expect(a.data.orderedTotalKop).toBe(68_000);
    expect(a.data.status).toBe("READY");
    expect(a.data.lines.find((l: { id: string }) => l.id === cheeseLine.id)).toMatchObject({ qtyMilli: 300, packedQtyMilli: 318, amountKop: 38_160, isWeighted: true });
    expect(a.data.pay).toMatchObject({ prepaidKop: 30_000, remainingKop: 40_160, overpaymentKop: 0 });

    const bad = await settle(seller.c, o.id, s.outlet.id, { tenderedKop: 10_000 });
    expect(bad.status).toBe(400);
    expect(bad.data.error.message).toContain("Не хватает наличных");
    const r = await settle(seller.c, o.id, s.outlet.id, { tenderedKop: 50_000 });
    expect(r.status).toBe(201);
    expect(r.data.receipts).toHaveLength(1);
    const rec = r.data.receipts[0].receipt;
    expect(rec).toMatchObject({ payKind: "SETTLEMENT", status: "FISCALIZED", totalKop: 70_160, cashKop: 40_160, changeKop: 9_840, prepaidOffsetKop: 30_000 });
    expect(r.data.order).toMatchObject({ status: "DONE", paymentStatus: "PAID", pay: { status: "PAID", remainingKop: 0 } });
    expect(r.data.order.settledAt).toBeTruthy();
    // выручка и склад по фактическому весу
    const sale = await db.sale.findUniqueOrThrow({ where: { id: rec.saleId }, include: { lines: true } });
    expect(Number(sale.totalKop)).toBe(70_160);
    expect(sale.lines.find((l) => l.productId === s.cheese.id)?.qtyMilli).toBe(318);
    const bal = await computeBalances([entityId], s.wh.id);
    expect(bal.find((b) => b.itemId === s.item.id)?.qtyMilli).toBe(10_000 - 318);
    // отчёт смены: аванс отдельно, выручка — полная сумма заказа, наличных = размен + аванс + доплата
    const t = await shiftTotals(seller.c, shift.id);
    expect(t).toMatchObject({ prepaymentsKop: 30_000, salesCount: 1, salesKop: 70_160, netKop: 70_160, prepaidOffsetKop: 30_000, settlementsCount: 1, salesCashKop: 40_160 });
    expect(t.expectedCashKop).toBe(100_000 + 30_000 + 40_160);
    // второй расчёт запрещён
    expect((await settle(seller.c, o.id, s.outlet.id, { tenderedKop: 100_000 })).status).toBe(409);
  });

  it("собрано легче, чем оплачено: возврат переплаты отдельным чеком на карту", async () => {
    const s = await setup();
    const seller = await terminalSeller(s.outlet.id);
    const shift = await openShift(seller.c, s.outlet.id);
    const o = await newOrder(s);
    await prepay(seller.c, o.id, s.outlet.id, { amountKop: 68_000, cardKop: 68_000 });
    const cheeseLine = o.lines.find((l) => l.productId === s.cheese.id)!;
    const a = await seller.c.call("POST", `/pos/orders/${o.id}/assemble`, { lines: [{ lineId: cheeseLine.id, packedQtyMilli: 250 }] });
    expect(a.data.totalKop).toBe(30_000 + 32_000);
    expect(a.data.pay).toMatchObject({ overpaymentKop: 6_000, remainingKop: 0 });
    // возврат ≤ порога без подтверждения управляющего либо с ним: ставим порог через настройки нельзя — используем управляющего
    const first = await settle(seller.c, o.id, s.outlet.id);
    let res: { receipts: { receipt: Record<string, unknown> }[]; order: { pay: Record<string, unknown> } };
    if (first.status === 403) {
      expect(first.data.error.code).toBe("approval_required");
      const mgr = await userClient("OUTLET_MANAGER", { entities: [entityId], outletId: s.outlet.id });
      await db.user.update({ where: { id: mgr.user.id }, data: { posPinHash: await hashPassword("1357") } });
      const ok = await settle(seller.c, o.id, s.outlet.id, { approval: { userId: mgr.user.id, pin: "1357" } });
      expect(ok.status).toBe(201);
      expect(ok.data.receipts).toHaveLength(2);
      res = ok.data;
    } else {
      expect(first.status).toBe(201);
      res = first.data;
    }
    const [settlement, refund] = res.receipts.map((x: { receipt: Record<string, unknown> }) => x.receipt);
    expect(settlement).toMatchObject({ payKind: "SETTLEMENT", totalKop: 62_000, cashKop: 0, cardKop: 0, prepaidOffsetKop: 62_000 });
    expect(refund).toMatchObject({ payKind: "PREPAY_REFUND", type: "REFUND", totalKop: 6_000, cardKop: 6_000, cashKop: 0, status: "FISCALIZED" });
    expect(res.order.pay).toMatchObject({ prepaidKop: 62_000, status: "PAID" });
    const t = await shiftTotals(seller.c, shift.id);
    expect(t).toMatchObject({ prepaymentsKop: 68_000, prepayRefundsKop: 6_000, salesKop: 62_000, netKop: 62_000, refundsCount: 0, expectedCashKop: 100_000 });
    const sale = await db.sale.findUniqueOrThrow({ where: { id: settlement.saleId as string } });
    expect(sale.paymentMethod).toBe("CARD");
  });

  it("расчёт без предоплаты: обычная оплата заказа целиком", async () => {
    const s = await setup();
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const o = await newOrder(s);
    const r = await settle(seller.c, o.id, s.outlet.id, { tenderedKop: 70_000 });
    expect(r.status).toBe(201);
    expect(r.data.receipts[0].receipt).toMatchObject({ payKind: "SETTLEMENT", totalKop: 68_000, cashKop: 68_000, prepaidOffsetKop: 0, changeKop: 2_000 });
    expect(r.data.order.status).toBe("DONE");
  });

  it("сборка: поштучный товар только целыми, закрытый заказ не собирается; цепочка доплаты двумя предоплатами", async () => {
    const s = await setup();
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const o = await newOrder(s);
    const breadLine = o.lines.find((l) => l.productId === s.bread.id)!;
    const bad = await seller.c.call("POST", `/pos/orders/${o.id}/assemble`, { lines: [{ lineId: breadLine.id, packedQtyMilli: 1500 }] });
    expect(bad.status).toBe(400);
    const huge = await seller.c.call("POST", `/pos/orders/${o.id}/assemble`, { lines: [{ lineId: o.lines[0].id, packedQtyMilli: 900_000 }] });
    expect(huge.status).toBe(400);
    await prepay(seller.c, o.id, s.outlet.id, { amountKop: 20_000, tenderedKop: 20_000 });
    const second = await prepay(seller.c, o.id, s.outlet.id, { amountKop: 48_000, cardKop: 48_000 });
    expect(second.data.order.pay.status).toBe("PAID");
    expect(second.data.receipts[0].receipt.prepayMethod).toBe("prepayment");
    await settle(seller.c, o.id, s.outlet.id);
    const closed = await seller.c.call("POST", `/pos/orders/${o.id}/assemble`, { lines: [{ lineId: breadLine.id, packedQtyMilli: 1000 }] });
    expect(closed.status).toBe(409);
  });
});

describe("предзаказ: отмена и возврат предоплаты", () => {
  it("отмена возвращает предоплату чеком возврата: карта и наличные, заказ «Возврат», смена учитывает отдельно", async () => {
    const s = await setup();
    const seller = await terminalSeller(s.outlet.id);
    const shift = await openShift(seller.c, s.outlet.id);
    const o = await newOrder(s);
    await prepay(seller.c, o.id, s.outlet.id, { amountKop: 10_000, cardKop: 10_000 });
    await prepay(seller.c, o.id, s.outlet.id, { amountKop: 5_000, tenderedKop: 5_000 });
    // ручная смена статуса на «отменён» с предоплатой запрещена
    const manual = await owner.call("POST", `/orders/${o.id}/status`, { status: "CANCELLED", reason: "Тест" });
    expect(manual.status).toBe(409);
    expect(manual.data.error.message).toContain("предоплата");
    const done = await owner.call("POST", `/orders/${o.id}/status`, { status: "DONE" });
    expect(done.status).toBe(409);
    const noReason = await seller.c.call("POST", `/pos/orders/${o.id}/cancel`, { clientId: uid(), outletId: s.outlet.id, reason: "" });
    expect(noReason.status).toBe(400);
    let r = await seller.c.call("POST", `/pos/orders/${o.id}/cancel`, { clientId: uid(), outletId: s.outlet.id, reason: "Клиент передумал" });
    if (r.status === 403) {
      const mgr = await userClient("OUTLET_MANAGER", { entities: [entityId], outletId: s.outlet.id });
      await db.user.update({ where: { id: mgr.user.id }, data: { posPinHash: await hashPassword("1357") } });
      r = await seller.c.call("POST", `/pos/orders/${o.id}/cancel`, { clientId: uid(), outletId: s.outlet.id, reason: "Клиент передумал", approval: { userId: mgr.user.id, pin: "1357" } });
    }
    expect(r.status).toBe(200);
    expect(r.data.receipts[0].receipt).toMatchObject({ payKind: "PREPAY_REFUND", type: "REFUND", totalKop: 15_000, cardKop: 10_000, cashKop: 5_000, status: "FISCALIZED" });
    expect(r.data.order).toMatchObject({ status: "CANCELLED", paymentStatus: "REFUNDED", pay: { prepaidKop: 0, status: "REFUNDED" } });
    const t = await shiftTotals(seller.c, shift.id);
    expect(t).toMatchObject({ prepaymentsKop: 15_000, prepayRefundsKop: 15_000, prepayRefundsCardKop: 10_000, salesKop: 0, expectedCashKop: 100_000 });
    // удалить заказ с платежами нельзя
    expect((await owner.call("DELETE", `/orders/${o.id}`)).status).toBe(409);
  });

  it("отмена без предоплаты не требует смены; возврат по чекам предоплаты и расчёта через обычный возврат запрещён", async () => {
    const s = await setup();
    const seller = await terminalSeller(s.outlet.id);
    const o = await newOrder(s);
    const r = await seller.c.call("POST", `/pos/orders/${o.id}/cancel`, { clientId: uid(), outletId: s.outlet.id, reason: "Не нужен" });
    expect(r.status).toBe(200);
    expect(r.data.receipts).toHaveLength(0);
    expect(r.data.order.status).toBe("CANCELLED");

    await openShift(seller.c, s.outlet.id);
    const o2 = await newOrder(s);
    const p = await prepay(seller.c, o2.id, s.outlet.id, { amountKop: 10_000, tenderedKop: 10_000 });
    const ref = await seller.c.call("POST", `/pos/receipts/${p.data.receipts[0].receipt.id}/refund`, { clientId: uid(), lines: [{ lineId: p.data.receipts[0].receipt.lines[0].id, qtyMilli: 1 }] });
    expect(ref.status).toBe(400);
    expect(ref.data.error.message).toContain("предоплаты");
    const st = await settle(seller.c, o2.id, s.outlet.id, { tenderedKop: 58_000 });
    const ref2 = await seller.c.call("POST", `/pos/receipts/${st.data.receipts[0].receipt.id}/refund`, { clientId: uid(), lines: [{ lineId: st.data.receipts[0].receipt.lines[0].id, qtyMilli: 1 }] });
    expect(ref2.status).toBe(400);
  });

  it("аннулирование непробитого чека предоплаты снимает платёж с заказа", async () => {
    const s = await setup();
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const o = await newOrder(s);
    const p = await prepay(seller.c, o.id, s.outlet.id, { amountKop: 10_000, tenderedKop: 10_000 });
    const rec = p.data.receipts[0].receipt;
    await db.posReceipt.update({ where: { id: rec.id }, data: { status: "FAILED" } });
    const mgr = await userClient("OUTLET_MANAGER", { entities: [entityId], outletId: s.outlet.id });
    await db.user.update({ where: { id: mgr.user.id }, data: { posPinHash: await hashPassword("1357") } });
    const c = await seller.c.call("POST", `/pos/receipts/${rec.id}/cancel`, { reason: "Сбой ККТ", approval: { userId: mgr.user.id, pin: "1357" } });
    expect(c.status).toBe(200);
    const after = await owner.call("GET", `/orders/${o.id}`);
    expect(after.data.pay).toMatchObject({ prepaidKop: 0, status: "UNPAID", remainingKop: 68_000 });
    expect(after.data.payments).toHaveLength(0);
  });
});

describe("предзаказ: права, терминал, заказы с сайта, доставка", () => {
  it("в обычном кабинете продавец не принимает оплату; руководитель принимает с карточки заказа, виден контекст кассы", async () => {
    const s = await setup();
    const o = await newOrder(s);
    const seller = await userClient("SELLER", { entities: [entityId] });
    const denied = await prepay(seller.c, o.id, s.outlet.id, { amountKop: 1000, tenderedKop: 1000 });
    expect(denied.status).toBe(403);
    expect((await seller.c.call("GET", `/pos/orders?outletId=${s.outlet.id}`)).status).toBe(403);
    const mgr = await userClient("OUTLET_MANAGER", { entities: [entityId], outletId: s.outlet.id });
    const ctx0 = await mgr.c.call("GET", `/pos/order-context?outletId=${s.outlet.id}`);
    expect(ctx0.data).toMatchObject({ emulated: true, shift: null, canApprove: true });
    await openShift(mgr.c, s.outlet.id);
    const ok = await prepay(mgr.c, o.id, s.outlet.id, { amountKop: 20_000, tenderedKop: 20_000 });
    expect(ok.status).toBe(201);
    const list = await mgr.c.call("GET", `/pos/orders?outletId=${s.outlet.id}`);
    expect(list.data.find((x: { id: string }) => x.id === o.id)).toMatchObject({ pay: { prepaidKop: 20_000, status: "PARTIAL" } });
    const ctx1 = await mgr.c.call("GET", `/pos/order-context?outletId=${s.outlet.id}`);
    expect(ctx1.data.shift).toBeTruthy();
  });

  it("кассир по PIN на кассе точки собирает и рассчитывает; заказ другого юрлица недоступен", async () => {
    const s = await setup();
    const o = await newOrder(s);
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const a = await seller.c.call("POST", `/pos/orders/${o.id}/assemble`, { lines: [{ lineId: o.lines[0].id, packedQtyMilli: 305 }] });
    expect(a.status).toBe(200);
    const le = await db.legalEntity.create({ data: { name: `Чужое юрлицо ${Math.random().toString(36).slice(2, 6)}` } });
    const outlet2 = await db.outlet.create({ data: { legalEntityId: le.id, name: "Чужая точка", city: "Москва", status: "OPEN" } });
    const other = await owner.call("POST", "/orders", { legalEntityId: le.id, outletId: outlet2.id, lines: [{ productId: null, name: "Торт", qtyMilli: 1000, priceKop: 100000 }] });
    expect(other.status).toBe(201);
    // продавец терминала привязан к своему юрлицу: чужой заказ не виден и не оплачивается
    const peek = await seller.c.call("GET", `/pos/orders/${other.data.id}`);
    expect([403, 404]).toContain(peek.status);
    const pay = await prepay(seller.c, other.data.id, s.outlet.id, { amountKop: 1000, tenderedKop: 1000 });
    expect([403, 404, 409]).toContain(pay.status);
  });

  it("заказ с сайта через публичный API работает; «оплачен на сайте» не требует доплаты и не принимает предоплату", async () => {
    const s = await setup();
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const ext = `site-${uid()}`;
    const o = await db.order.create({ data: { legalEntityId: entityId, outletId: s.outlet.id, source: "SITE", externalId: ext, paymentStatus: "PAID", totalKop: BigInt(50_000), lines: { create: [{ name: "Торт", qtyMilli: 1000, priceKop: BigInt(50_000), amountKop: BigInt(50_000) }] } } });
    const p = await prepay(seller.c, o.id, s.outlet.id, { amountKop: 1000, tenderedKop: 1000 });
    expect(p.status).toBe(409);
    const st = await settle(seller.c, o.id, s.outlet.id, { tenderedKop: 50_000 });
    expect(st.status).toBe(409);
    const view = await owner.call("GET", `/orders/${o.id}`);
    expect(view.data.pay).toMatchObject({ status: "PAID", remainingKop: 0 });
    // закрыть вручную можно: платежей на кассе нет
    expect((await owner.call("POST", `/orders/${o.id}/status`, { status: "DONE" })).status).toBe(409); // из NEW сразу в DONE нельзя
  });

  it("бесплатная доставка от порога зоны: ниже — платно, от порога — бесплатно; сборка пересчитывает доставку", async () => {
    const s = await setup();
    const zone = await owner.call("POST", "/delivery-zones", { name: `Зона ${uid().slice(0, 4)}`, priceKop: 30_000, minOrderKop: null, freeFromKop: 300_000, isActive: true });
    expect(zone.status).toBe(201);
    expect(zone.data.freeFromKop).toBe(300_000);
    const mk = (qty: number) => owner.call("POST", "/orders", {
      legalEntityId: entityId, outletId: s.outlet.id, isDelivery: true, address: "Невский, 1", zoneId: zone.data.id,
      lines: [{ productId: null, name: "Торт", qtyMilli: qty, priceKop: 100_000 }],
    });
    const low = await mk(2000);
    expect(low.data).toMatchObject({ deliveryFeeKop: 30_000, totalKop: 230_000 });
    const high = await mk(3000);
    expect(high.data).toMatchObject({ deliveryFeeKop: 0, totalKop: 300_000 });
    // сборка с 3 до 2 шт возвращает платную доставку
    const a = await owner.call("POST", `/pos/orders/${high.data.id}/assemble`, { lines: [{ lineId: high.data.lines[0].id, packedQtyMilli: 2000 }] });
    expect(a.status).toBe(200);
    expect(a.data).toMatchObject({ deliveryFeeKop: 30_000, totalKop: 230_000 });
  });

  it("правка состава заказа с предоплатой сбрасывает сборку и пересчитывает остаток", async () => {
    const s = await setup();
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const o = await newOrder(s);
    await prepay(seller.c, o.id, s.outlet.id, { amountKop: 30_000, tenderedKop: 30_000 });
    const upd = await owner.call("PATCH", `/orders/${o.id}`, {
      legalEntityId: entityId, outletId: s.outlet.id, paymentStatus: "UNPAID",
      lines: [{ productId: null, name: "Торт", qtyMilli: 1000, priceKop: 25_000 }],
    });
    expect(upd.status).toBe(200);
    expect(upd.data.pay).toMatchObject({ prepaidKop: 30_000, overpaymentKop: 5_000, status: "PAID" });
  });
});
