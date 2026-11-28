import { describe, expect, it } from "vitest";
import {
  calcOrderTotals, deliveryFee, orderPayState, orderReceiptLines, parsePackedGrams, prepayMethodFor, prepaymentReceiptLines, prepayRefundSplit, settlementPlan,
} from "@/lib/pos/preorder";
import { shiftTotals } from "@/lib/pos/calc";
import { buildAtolRequest, DEFAULT_ATOL_SETTINGS, EmulatorAdapter, receiptTags, TAG_1212, TAG_1214, type FiscalTask } from "@/lib/pos/fiscal";
import { netRevenueSplit, splitFromTotals } from "@/lib/calc/pos-finance";

const cheese = { name: "Сыр", productId: "p1", priceKop: 120_000, qtyMilli: 300, isWeighted: true, unit: "кг" };
const bread = { name: "Багет", productId: "p2", priceKop: 16_000, qtyMilli: 2000 };

describe("заказ: сумма и сборка по фактическому весу", () => {
  it("заказано 300 г, собрано 318 г: сумма пересчитывается", () => {
    const ordered = calcOrderTotals([cheese, bread], { deliveryFeeKop: 0 });
    expect(ordered.totalKop).toBe(36_000 + 32_000);
    const packed = calcOrderTotals([{ ...cheese, packedQtyMilli: 318 }, bread], { deliveryFeeKop: 0 });
    expect(packed.lines[0].grossKop).toBe(38_160);
    expect(packed.totalKop).toBe(38_160 + 32_000);
  });

  it("процент скидки пересчитывается по факту, фиксированная скидка не превышает сумму товаров", () => {
    const t = calcOrderTotals([{ ...cheese, packedQtyMilli: 500 }], { discountBp: 1000 });
    expect(t.subtotalKop).toBe(60_000);
    expect(t.discountKop).toBe(6_000);
    expect(calcOrderTotals([{ ...cheese, packedQtyMilli: 100 }], { discountKop: 50_000 }).discountKop).toBe(12_000);
    expect(calcOrderTotals([cheese], { discountKop: 1000, deliveryFeeKop: 30_000 }).totalKop).toBe(36_000 - 1000 + 30_000);
  });

  it("сумма строк чека равна сумме заказа: скидка разнесена, доставка отдельной услугой", () => {
    const { lines, totals } = orderReceiptLines([cheese, bread], { discountKop: 1001, deliveryFeeKop: 25_000 });
    expect(lines.reduce((a, l) => a + l.amountKop, 0)).toBe(totals.totalKop);
    expect(lines.at(-1)).toMatchObject({ name: "Доставка", service: true, amountKop: 25_000 });
    expect(lines.slice(0, 2).reduce((a, l) => a + l.discountKop, 0)).toBe(1001);
  });

  it("бесплатная доставка от порога зоны", () => {
    const zone = { priceKop: 30_000, freeFromKop: 300_000 };
    expect(deliveryFee(zone, 299_999)).toBe(30_000);
    expect(deliveryFee(zone, 300_000)).toBe(0);
    expect(deliveryFee({ priceKop: 30_000, freeFromKop: null }, 9_999_999)).toBe(30_000);
    expect(deliveryFee(null, 100)).toBe(0);
  });

  it("ввод фактического веса", () => {
    expect(parsePackedGrams("318")).toBe(318);
    expect(parsePackedGrams("317,6")).toBe(318);
    expect(parsePackedGrams("abc")).toBeNull();
    expect(parsePackedGrams("100001")).toBeNull();
  });
});

describe("оплата заказа: предоплата, остаток, переплата", () => {
  it("не оплачен → частично → оплачен", () => {
    expect(orderPayState(10_000, [])).toMatchObject({ status: "UNPAID", remainingKop: 10_000, prepaidKop: 0 });
    const part = orderPayState(10_000, [{ kind: "PREPAYMENT", cashKop: 3_000, cardKop: 0 }]);
    expect(part).toMatchObject({ status: "PARTIAL", remainingKop: 7_000, overpaymentKop: 0 });
    const full = orderPayState(10_000, [{ kind: "PREPAYMENT", cashKop: 3_000, cardKop: 0 }, { kind: "PREPAYMENT", cashKop: 0, cardKop: 7_000 }]);
    expect(full).toMatchObject({ status: "PAID", remainingKop: 0, prepaidCardKop: 7_000, prepaidCashKop: 3_000 });
  });

  it("сборка на меньшую сумму даёт переплату к возврату", () => {
    const s = orderPayState(8_000, [{ kind: "PREPAYMENT", cashKop: 0, cardKop: 10_000 }]);
    expect(s).toMatchObject({ remainingKop: 0, overpaymentKop: 2_000, status: "PAID" });
    expect(settlementPlan(8_000, 10_000)).toEqual({ offsetKop: 8_000, dueKop: 0, refundKop: 2_000 });
  });

  it("окончательный расчёт: зачёт предоплаты и доплата", () => {
    expect(settlementPlan(68_000, 30_000)).toEqual({ offsetKop: 30_000, dueKop: 38_000, refundKop: 0 });
    expect(settlementPlan(68_000, 0)).toEqual({ offsetKop: 0, dueKop: 68_000, refundKop: 0 });
    expect(settlementPlan(68_000, 68_000)).toEqual({ offsetKop: 68_000, dueKop: 0, refundKop: 0 });
  });

  it("возврат предоплаты уменьшает остаток, отмена даёт «Возврат»", () => {
    const ledger = [{ kind: "PREPAYMENT" as const, cashKop: 5_000, cardKop: 0 }, { kind: "REFUND" as const, cashKop: 5_000, cardKop: 0 }];
    expect(orderPayState(10_000, ledger, { cancelled: true })).toMatchObject({ status: "REFUNDED", prepaidKop: 0 });
    expect(orderPayState(10_000, ledger)).toMatchObject({ status: "UNPAID", remainingKop: 10_000 });
  });

  it("выданный заказ — оплачен; «оплачен вручную» без платежей на кассе доплат не требует", () => {
    expect(orderPayState(10_000, [], { settled: true })).toMatchObject({ status: "PAID", remainingKop: 0 });
    expect(orderPayState(10_000, [], { legacyPaid: true })).toMatchObject({ status: "PAID", remainingKop: 0 });
  });

  it("возврат предоплаты: сначала на карту, но не больше принятого картой", () => {
    expect(prepayRefundSplit(5_000, 3_000)).toEqual({ cardKop: 3_000, cashKop: 2_000 });
    expect(prepayRefundSplit(2_000, 3_000)).toEqual({ cardKop: 2_000, cashKop: 0 });
    expect(prepayRefundSplit(2_000, 0)).toEqual({ cardKop: 0, cashKop: 2_000 });
  });
});

describe("предоплатные чеки: способ расчёта и позиции", () => {
  const { lines } = orderReceiptLines([cheese, bread], { deliveryFeeKop: 0 });
  it("100% — «предоплата 100%», частями — «предоплата»", () => {
    expect(prepayMethodFor(68_000, 68_000, 0)).toBe("fullPrepayment");
    expect(prepayMethodFor(30_000, 68_000, 0)).toBe("prepayment");
    expect(prepayMethodFor(38_000, 68_000, 30_000)).toBe("prepayment");
  });
  it("сумма позиций частичной предоплаты равна принятым деньгам", () => {
    const part = prepaymentReceiptLines(lines, 30_001);
    expect(part.reduce((a, l) => a + l.amountKop, 0)).toBe(30_001);
    expect(prepaymentReceiptLines(lines, 68_000)).toBe(lines);
    const over = prepaymentReceiptLines(lines, 70_000);
    expect(over.reduce((a, l) => a + l.amountKop, 0)).toBe(70_000);
  });
  it("нечего разносить — одна позиция", () => {
    const one = prepaymentReceiptLines([], 5_000, "Предоплата по заказу №7");
    expect(one).toHaveLength(1);
    expect(one[0]).toMatchObject({ name: "Предоплата по заказу №7", amountKop: 5_000 });
  });
});

describe("задание ККТ: предоплата, зачёт, возврат", () => {
  const op = { name: "Анна" };
  const receipt = (over: Partial<Extract<FiscalTask, { receipt: unknown }>["receipt"]>) => ({
    lines: [{ name: "Сыр", priceKop: 120_000, qtyMilli: 318, amountKop: 38_160, isWeighted: true }], totalKop: 38_160, cashKop: 38_160, cardKop: 0, tenderedKop: 38_160, ...over,
  });

  it("предоплата 100%: позиции с признаком 1214=1", () => {
    const task: FiscalTask = { id: "t", kind: "sell", operator: op, receipt: receipt({ lines: [{ name: "Сыр", priceKop: 120_000, qtyMilli: 300, amountKop: 36_000, isWeighted: true, paymentMethod: "fullPrepayment" }], totalKop: 36_000, cashKop: 36_000, tenderedKop: 36_000 }) };
    const req = buildAtolRequest(task, DEFAULT_ATOL_SETTINGS) as { items: { paymentMethod: string; paymentObject: string }[]; payments: unknown[] };
    expect(req.items[0]).toMatchObject({ paymentMethod: "fullPrepayment", paymentObject: "commodity" });
    expect(req.payments).toEqual([{ type: "cash", sum: 360 }]);
  });

  it("окончательный расчёт: «полный расчёт» и оплата типом «предоплата» (зачёт аванса)", () => {
    const task: FiscalTask = { id: "t", kind: "sell", operator: op, receipt: receipt({ totalKop: 38_160, cashKop: 8_160, tenderedKop: 10_000, prepaidOffsetKop: 30_000 }) };
    const req = buildAtolRequest(task, DEFAULT_ATOL_SETTINGS) as { items: { paymentMethod: string }[]; payments: { type: string; sum: number }[]; total: number };
    expect(req.items[0].paymentMethod).toBe("fullPayment");
    expect(req.payments).toEqual([{ type: "cash", sum: 100 }, { type: "prepayment", sum: 300 }]);
    expect(req.total).toBe(381.6);
    const tags = receiptTags(task as Extract<FiscalTask, { receipt: unknown }>);
    expect(tags.items[0]).toEqual({ tag1214: TAG_1214.fullPayment, tag1212: TAG_1212.commodity });
    expect(tags.payments.find((p) => p.type === "prepayment")).toMatchObject({ code: 2, sumKop: 30_000 });
  });

  it("возврат предоплаты и доставка-услуга", () => {
    const task: FiscalTask = { id: "t", kind: "sellReturn", operator: op, receipt: receipt({ lines: [{ name: "Доставка", priceKop: 25_000, qtyMilli: 1000, amountKop: 25_000, isWeighted: false, paymentMethod: "prepayment", paymentObject: "service" }], totalKop: 25_000, cashKop: 0, cardKop: 25_000, tenderedKop: 0 }) };
    const req = buildAtolRequest(task, DEFAULT_ATOL_SETTINGS) as { type: string; items: { paymentMethod: string; paymentObject: string }[]; payments: unknown[] };
    expect(req.type).toBe("sellReturn");
    expect(req.items[0]).toMatchObject({ paymentMethod: "prepayment", paymentObject: "service" });
    expect(req.payments).toEqual([{ type: "electronically", sum: 250 }]);
  });

  it("эмулятор честно помечен и отдаёт реквизиты для проверки", async () => {
    const res = await new EmulatorAdapter().execute({ id: "t", kind: "sell", operator: op, receipt: receipt({ prepaidOffsetKop: 100 }) });
    expect(res.emulated).toBe(true);
    expect((res.info as { tags: { payments: { type: string }[] } }).tags.payments.some((p) => p.type === "prepayment")).toBe(true);
  });
});

describe("смена: предоплаты отдельно от выручки", () => {
  const rec = (o: Partial<Parameters<typeof shiftTotals>[1][number]>) => ({ type: "SALE" as const, status: "FISCALIZED" as const, totalKop: 0, cashKop: 0, cardKop: 0, discountKop: 0, ...o });
  const receipts = [
    rec({ payKind: "PREPAYMENT", totalKop: 30_000, cashKop: 30_000 }),
    rec({ payKind: "PREPAYMENT", totalKop: 10_000, cardKop: 10_000 }),
    rec({ payKind: "SETTLEMENT", totalKop: 68_000, cashKop: 28_000, cardKop: 0, prepaidOffsetKop: 40_000 }),
    rec({ type: "REFUND", payKind: "PREPAY_REFUND", totalKop: 5_000, cashKop: 5_000 }),
    rec({ totalKop: 16_000, cashKop: 16_000 }),
  ];
  const t = shiftTotals(100_000, receipts, []);

  it("аванс не входит в продажи и выручку", () => {
    expect(t).toMatchObject({ salesCount: 2, salesKop: 84_000, netKop: 84_000, prepaymentsCount: 2, prepaymentsKop: 40_000, prepaymentsCashKop: 30_000, prepaymentsCardKop: 10_000, prepayRefundsKop: 5_000, settlementsCount: 1, prepaidOffsetKop: 40_000, refundsCount: 0 });
  });
  it("в кассе: наличные предоплаты и доплаты, минус возврат предоплаты", () => {
    expect(t.expectedCashKop).toBe(100_000 + 28_000 + 16_000 + 30_000 - 5_000);
  });
  it("финансы получают движение денег: предоплата входит один раз, зачёт — нет", () => {
    expect(splitFromTotals(t)).toEqual({ cashKop: 28_000 + 16_000 + 30_000 - 5_000, cardKop: 10_000, netKop: 84_000 });
    expect(netRevenueSplit(receipts).cashKop).toBe(69_000);
  });
  it("без предоплат итоги прежние", () => {
    const old = shiftTotals(0, [rec({ totalKop: 100, cashKop: 100 })], []);
    expect(old).toMatchObject({ prepaymentsKop: 0, prepayRefundsKop: 0, expectedCashKop: 100, netKop: 100 });
  });
});
