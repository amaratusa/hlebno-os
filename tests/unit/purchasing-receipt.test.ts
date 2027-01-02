import { describe, expect, it } from "vitest";
import { formatReceiptAmount, isPartialPurchaseReceipt, receivedOfLabel } from "@/lib/purchasing-receipt";

describe("частичная приёмка заявки", () => {
  it("показывает 9 из 10 л и признак частичной приёмки", () => {
    const lines = [{ qtyMilli: 10_000, receivedMilli: 9_000 }];
    expect(receivedOfLabel(9_000, 10_000, "л")).toBe("принято 9 из 10 л");
    expect(isPartialPurchaseReceipt(lines, "APPROVED")).toBe(true);
    expect(isPartialPurchaseReceipt(lines, "SENT")).toBe(true);
  });

  it("не помечает полную, нулевую и закрытую приёмку", () => {
    expect(isPartialPurchaseReceipt([{ qtyMilli: 10_000, receivedMilli: 10_000 }], "RECEIVED")).toBe(false);
    expect(isPartialPurchaseReceipt([{ qtyMilli: 10_000, receivedMilli: 0 }], "APPROVED")).toBe(false);
    expect(isPartialPurchaseReceipt([{ qtyMilli: 10_000, receivedMilli: 9_000 }], "CANCELLED")).toBe(false);
    expect(formatReceiptAmount(2_500)).toBe("2,5");
  });
});
