import { describe, expect, it } from "vitest";
import { cashOpHash, cashOpsTransfers, dayRevenueKey, mergeSplits, netRevenueSplit, revenueHash, shiftBusinessDate, splitFromTotals } from "@/lib/calc/pos-finance";
import { shiftTotals, type ShiftReceiptLite } from "@/lib/pos/calc";

const sale = (cash: number, card: number, status: ShiftReceiptLite["status"] = "FISCALIZED"): ShiftReceiptLite => ({
  type: "SALE", status, totalKop: cash + card, cashKop: cash, cardKop: card, discountKop: 0,
});
const refund = (cash: number, card: number): ShiftReceiptLite => ({
  type: "REFUND", status: "FISCALIZED", totalKop: cash + card, cashKop: cash, cardKop: card, discountKop: 0,
});

describe("выручка кассы для финансов", () => {
  it("чистая выручка — продажи минус возвраты, без внесений и изъятий", () => {
    const receipts = [sale(10_000, 40_000), sale(5_000, 0), refund(2_000, 3_000)];
    const split = netRevenueSplit(receipts);
    expect(split.cashKop).toBe(13_000);
    expect(split.cardKop).toBe(37_000);
    expect(split.netKop).toBe(50_000);
    const t = shiftTotals(8_000, receipts, [{ type: "CASH_IN", amountKop: 1_000 }, { type: "CASH_OUT", amountKop: 2_000 }]);
    expect(splitFromTotals(t)).toEqual(split);
    expect(t.expectedCashKop).toBe(8_000 + 13_000 + 1_000 - 2_000);
    expect(cashOpsTransfers(t && [{ type: "CASH_IN", amountKop: 1_000 }, { type: "CASH_OUT", amountKop: 2_000 }])).toEqual({ inKop: 1_000, outKop: 2_000 });
  });

  it("не учитывает аннулированные чеки и складывает смены за день", () => {
    const a = netRevenueSplit([sale(10_000, 0), { ...sale(99_000, 0), status: "CANCELLED" }]);
    const b = netRevenueSplit([sale(0, 7_000)]);
    expect(mergeSplits([a, b])).toEqual({ cashKop: 10_000, cardKop: 7_000, netKop: 17_000 });
  });

  it("ключи идемпотентности различают смену, день и вид оплаты", () => {
    expect(revenueHash("SHIFT", "s1", "cash")).not.toBe(revenueHash("SHIFT", "s1", "card"));
    expect(revenueHash("SHIFT", "s1", "cash")).not.toBe(revenueHash("DAY", "s1", "cash"));
    expect(cashOpHash("op1")).toBe("pos-cash:op1");
    expect(dayRevenueKey("out", "2026-11-27")).toBe("out:2026-11-27");
  });

  it("дата смены — календарный день закрытия в Москве", () => {
    // 27 ноября 2026, 23:30 UTC+3 = 20:30 UTC того же дня
    expect(shiftBusinessDate("2026-11-27T20:30:00.000Z")).toBe("2026-11-27");
    // 28 ноября 00:30 UTC+3 = 27 ноября 21:30 UTC
    expect(shiftBusinessDate("2026-11-27T21:30:00.000Z")).toBe("2026-11-28");
  });
});
