import { describe, expect, it } from "vitest";
import { applyStockDeltas, canShowExactStock, mergeOutletStock, stockLabel, stockTone } from "@/lib/pos/stock";

describe("подпись остатка на плитке кассы", () => {
  it("штуки и килограммы по-русски, ноль — «нет»", () => {
    expect(stockLabel({ onHandMilli: 12_000, unit: "шт", isWeighted: false })).toBe("12 шт");
    expect(stockLabel({ onHandMilli: 3_400, unit: "кг", isWeighted: true })).toBe("3,4 кг");
    expect(stockLabel({ onHandMilli: 8_000, unit: "кг", isWeighted: true })).toBe("8 кг");
    expect(stockLabel({ onHandMilli: 250, unit: "кг", isWeighted: true })).toBe("0,25 кг");
    expect(stockLabel({ onHandMilli: 1_500, unit: "шт", isWeighted: false })).toBe("1,5 шт");
    expect(stockLabel({ onHandMilli: 0, unit: "шт", isWeighted: false })).toBe("нет");
    expect(stockLabel({ onHandMilli: -500, unit: "шт", isWeighted: false })).toBe("нет");
  });

  it("тон: нет, мало по порогу карточки или по умолчанию 3 шт / 0,5 кг", () => {
    expect(stockTone({ onHandMilli: 0, minQtyMilli: null, isWeighted: false })).toBe("out");
    expect(stockTone({ onHandMilli: 3_000, minQtyMilli: null, isWeighted: false })).toBe("low");
    expect(stockTone({ onHandMilli: 3_001, minQtyMilli: null, isWeighted: false })).toBe("ok");
    expect(stockTone({ onHandMilli: 500, minQtyMilli: null, isWeighted: true })).toBe("low");
    expect(stockTone({ onHandMilli: 501, minQtyMilli: null, isWeighted: true })).toBe("ok");
    expect(stockTone({ onHandMilli: 10_000, minQtyMilli: 12_000, isWeighted: false })).toBe("low");
    expect(stockTone({ onHandMilli: 12_001, minQtyMilli: 12_000, isWeighted: false })).toBe("ok");
    expect(stockTone({ onHandMilli: 2_000, minQtyMilli: 0, isWeighted: false })).toBe("low");
  });

  it("не показывает числа при очереди, офлайне или несверенной точке", () => {
    const ready = { online: true, currentOutlet: "a", verifiedOutlet: "a", queued: 0 };
    expect(canShowExactStock(ready)).toBe(true);
    expect(canShowExactStock({ ...ready, queued: 1 })).toBe(false);
    expect(canShowExactStock({ ...ready, online: false })).toBe(false);
    expect(canShowExactStock({ ...ready, currentOutlet: "b" })).toBe(false);
    expect(canShowExactStock({ ...ready, verifiedOutlet: null })).toBe(false);
  });

  it("слияние с ответом сервера и локальный сдвиг после продажи", () => {
    const products = [
      { id: "bag", name: "Багет", stock: { onHandMilli: 20_000, unit: "шт", minQtyMilli: null } },
      { id: "cap", name: "Капучино", stock: null },
    ];
    const merged = mergeOutletStock(products, [
      { productId: "bag", onHandMilli: 18_000, unit: "шт", minQtyMilli: 3_000, isWeighted: false },
    ]);
    expect(merged[0].stock).toEqual({ onHandMilli: 18_000, unit: "шт", minQtyMilli: 3_000 });
    expect(merged[1].stock).toBeNull();
    const afterSale = applyStockDeltas(merged, [{ productId: "bag", qtyMilli: -2_000 }, { productId: "cap", qtyMilli: -1_000 }]);
    expect(afterSale[0].stock?.onHandMilli).toBe(16_000);
    expect(afterSale[1].stock).toBeNull();
  });
});
