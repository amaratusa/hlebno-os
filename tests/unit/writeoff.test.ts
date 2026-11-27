import { describe, expect, it } from "vitest";
import { actTotalKop, insufficientStock, lineAmountKop, resolveUnitCostKop } from "@/lib/calc/writeoff";

describe("акт списания: суммы", () => {
  it("считает сумму строки и акта", () => {
    expect(lineAmountKop(2000, 15_000)).toBe(30_000); // 2 шт × 150 ₽
    expect(lineAmountKop(250, 890_00)).toBe(22_250); // 0,25 кг × 890 ₽
    expect(lineAmountKop(0, 100)).toBe(0);
    expect(actTotalKop([
      { itemId: "a", qtyMilli: 2000, unitCostKop: 15_000 },
      { itemId: "b", qtyMilli: 1000, unitCostKop: 4_000 },
    ])).toBe(34_000);
  });

  it("берёт учётную цену, иначе последнюю закупочную", () => {
    expect(resolveUnitCostKop(1200, 900)).toBe(1200);
    expect(resolveUnitCostKop(null, 900)).toBe(900);
    expect(resolveUnitCostKop(null, null)).toBe(0);
  });
});

describe("акт списания: остаток", () => {
  it("предупреждает, если не хватает, и суммирует одинаковые позиции", () => {
    const w = insufficientStock(
      [
        { itemId: "bread", qtyMilli: 3000, unitCostKop: 100 },
        { itemId: "bread", qtyMilli: 2000, unitCostKop: 100 },
        { itemId: "milk", qtyMilli: 500, unitCostKop: 100 },
      ],
      [
        { itemId: "bread", qtyMilli: 4000 },
        { itemId: "milk", qtyMilli: 500 },
      ],
    );
    expect(w).toEqual([{ itemId: "bread", needMilli: 5000, haveMilli: 4000, shortMilli: 1000 }]);
    expect(insufficientStock([{ itemId: "bread", qtyMilli: 1000, unitCostKop: 1 }], [{ itemId: "bread", qtyMilli: 1000 }])).toEqual([]);
  });
});
