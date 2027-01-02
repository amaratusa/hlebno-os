import { describe, expect, it } from "vitest";
import {
  DEFAULT_EVENING_DISCOUNT_CONFIG,
  applyEveningDiscountKop,
  getMskClock,
  isEveningDiscountActive,
  isPastryCategory,
  parseQaTimeOverride,
} from "@/lib/site/evening-discount";

describe("evening-discount («Спасаем выпечку»)", () => {
  it("correctly converts UTC timestamps to Europe/Moscow (UTC+3) across boundary edges", () => {
    // 16:59:59 UTC = 19:59:59 MSK -> NOT active
    const before = new Date("2027-01-02T16:59:59.000Z");
    expect(getMskClock(before)).toEqual({ hour: 19, minute: 59, formatted: "19:59" });
    expect(isEveningDiscountActive(DEFAULT_EVENING_DISCOUNT_CONFIG, before)).toBe(false);

    // 17:00:00 UTC = 20:00:00 MSK -> ACTIVE
    const start = new Date("2027-01-02T17:00:00.000Z");
    expect(getMskClock(start)).toEqual({ hour: 20, minute: 0, formatted: "20:00" });
    expect(isEveningDiscountActive(DEFAULT_EVENING_DISCOUNT_CONFIG, start)).toBe(true);

    // 17:59:59 UTC = 20:59:59 MSK -> ACTIVE
    const endInside = new Date("2027-01-02T17:59:59.000Z");
    expect(isEveningDiscountActive(DEFAULT_EVENING_DISCOUNT_CONFIG, endInside)).toBe(true);

    // 18:00:00 UTC = 21:00:00 MSK -> NOT active (closed)
    const closed = new Date("2027-01-02T18:00:00.000Z");
    expect(getMskClock(closed)).toEqual({ hour: 21, minute: 0, formatted: "21:00" });
    expect(isEveningDiscountActive(DEFAULT_EVENING_DISCOUNT_CONFIG, closed)).toBe(false);

    // 21:00:00 UTC = 00:00:00 MSK (next day midnight) -> NOT active
    const midnight = new Date("2027-01-02T21:00:00.000Z");
    expect(getMskClock(midnight).hour).toBe(0);
    expect(isEveningDiscountActive(DEFAULT_EVENING_DISCOUNT_CONFIG, midnight)).toBe(false);
  });

  it("restricts discount strictly to category «Выпечка» (never bread or sweets)", () => {
    expect(isPastryCategory("Выпечка")).toBe(true);
    expect(isPastryCategory("  выпечка ")).toBe(true);
    expect(isPastryCategory("Хлеб")).toBe(false);
    expect(isPastryCategory("Сладкое")).toBe(false);
    expect(isPastryCategory("Завтраки")).toBe(false);
    expect(isPastryCategory(null)).toBe(false);
  });

  it("applies 30% discount only to «Выпечка» during 20:00–21:00 MSK", () => {
    const at2015Msk = new Date("2027-01-02T17:15:00.000Z");
    const at1915Msk = new Date("2027-01-02T16:15:00.000Z");

    // Croissant 220 ₽ -> 154 ₽
    const croissant = applyEveningDiscountKop(BigInt(22000), "Выпечка", DEFAULT_EVENING_DISCOUNT_CONFIG, at2015Msk);
    expect(croissant.applied).toBe(true);
    expect(croissant.unitPriceKop).toBe(BigInt(15400));
    expect(croissant.discountPerUnitKop).toBe(BigInt(6600));
    expect(croissant.discountPct).toBe(30);

    // Bread 340 ₽ at 20:15 -> NO discount
    const bread = applyEveningDiscountKop(BigInt(34000), "Хлеб", DEFAULT_EVENING_DISCOUNT_CONFIG, at2015Msk);
    expect(bread.applied).toBe(false);
    expect(bread.unitPriceKop).toBe(BigInt(34000));

    // Croissant at 19:15 -> NO discount
    const earlyCroissant = applyEveningDiscountKop(BigInt(22000), "Выпечка", DEFAULT_EVENING_DISCOUNT_CONFIG, at1915Msk);
    expect(earlyCroissant.applied).toBe(false);
    expect(earlyCroissant.unitPriceKop).toBe(BigInt(22000));

    // Disabled config -> NO discount even at 20:15
    const disabled = applyEveningDiscountKop(
      BigInt(22000),
      "Выпечка",
      { ...DEFAULT_EVENING_DISCOUNT_CONFIG, enabled: false },
      at2015Msk,
    );
    expect(disabled.applied).toBe(false);
  });

  it("parses valid QA time override strings and rejects invalid ones", () => {
    expect(parseQaTimeOverride("20:15")).toEqual({ hour: 20, minute: 15, formatted: "20:15" });
    expect(parseQaTimeOverride("9:05")).toEqual({ hour: 9, minute: 5, formatted: "09:05" });
    expect(parseQaTimeOverride("25:00")).toBeNull();
    expect(parseQaTimeOverride("bad")).toBeNull();
  });
});
