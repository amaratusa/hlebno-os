import { describe, expect, it } from "vitest";
import { applyModifiers, costOfPlan, goodUnits, planConsumption, proportionalReturn, type ItemInfo, type Resolver, type TechCard } from "@/lib/calc/consumption";
import { movementSign, balances } from "@/lib/calc/stock";

const items: Record<string, ItemInfo> = {
  beans: { id: "beans", name: "Зёрна", unit: "кг", costKop: 150_000, semiRecipeFamilyId: null }, // 1500 ₽/кг
  milk: { id: "milk", name: "Молоко", unit: "л", costKop: 9_000, semiRecipeFamilyId: null },
  oat: { id: "oat", name: "Овсяное молоко", unit: "л", costKop: 30_000, semiRecipeFamilyId: null },
  cup: { id: "cup", name: "Стакан", unit: "шт", costKop: 800, semiRecipeFamilyId: null },
  sugar: { id: "sugar", name: "Сахар", unit: "кг", costKop: 8_000, semiRecipeFamilyId: null },
  water: { id: "water", name: "Вода", unit: "л", costKop: 100, semiRecipeFamilyId: null },
  syrup: { id: "syrup", name: "Сироп ванильный", unit: "л", costKop: null, semiRecipeFamilyId: "fam-syrup" },
  loop: { id: "loop", name: "Цикл", unit: "л", costKop: null, semiRecipeFamilyId: "fam-loop" },
  ghost: { id: "ghost", name: "Заготовка без карты", unit: "кг", costKop: 5_000, semiRecipeFamilyId: "fam-none" },
};
const cappuccino: TechCard = {
  yieldQty: 1, lossBp: null, packagingCostKop: null, directCostKop: null,
  ingredients: [{ itemId: "beans", qtyMilli: 18 }, { itemId: "milk", qtyMilli: 180 }, { itemId: "cup", qtyMilli: 1000 }],
};
const families: Record<string, TechCard> = {
  // 1 л сиропа: 600 г сахара + 500 мл воды
  "fam-syrup": { yieldQty: 1, lossBp: null, packagingCostKop: 1_000, directCostKop: null, ingredients: [{ itemId: "sugar", qtyMilli: 600 }, { itemId: "water", qtyMilli: 500 }] },
  "fam-loop": { yieldQty: 1, lossBp: null, packagingCostKop: null, directCostKop: null, ingredients: [{ itemId: "loop", qtyMilli: 1000 }] },
};
const resolver: Resolver = { cardOfFamily: (f) => families[f] ?? null, item: (id) => items[id] };
const qtyOf = (plan: { items: { itemId: string; qtyMilli: number }[] }, id: string) => plan.items.find((i) => i.itemId === id)?.qtyMilli;

describe("расход сырья по техкарте при продаже", () => {
  it("1 капучино: зёрна 18 г, молоко 180 мл, стакан 1 шт; 3 капучино — втрое", () => {
    const one = planConsumption(cappuccino, 1000, resolver);
    expect(qtyOf(one, "beans")).toBe(18);
    expect(qtyOf(one, "milk")).toBe(180);
    expect(qtyOf(one, "cup")).toBe(1000);
    const three = planConsumption(cappuccino, 3000, resolver);
    expect(qtyOf(three, "beans")).toBe(54);
    expect(qtyOf(three, "cup")).toBe(3000);
  });

  it("себестоимость из цен сырья: 18 г × 1500 ₽/кг + 180 мл × 90 ₽/л + стакан 8 ₽ = 51,2 ₽", () => {
    const plan = planConsumption(cappuccino, 1000, resolver);
    const c = costOfPlan(plan, resolver);
    expect(c.costKop).toBe(2700 + 1620 + 800);
    expect(c.missingCost).toEqual([]);
  });

  it("техкарта на партию и потери: выход 10, потери 10% — на одно изделие 1/9 партии", () => {
    const batch: TechCard = { yieldQty: 10, lossBp: 1000, packagingCostKop: 900, directCostKop: null, ingredients: [{ itemId: "milk", qtyMilli: 9000 }] };
    expect(goodUnits(batch)).toBe(9);
    const p = planConsumption(batch, 1000, resolver);
    expect(qtyOf(p, "milk")).toBe(1000);
    expect(p.extraCostKop).toBe(100); // упаковка в рублях, на одно изделие
    expect(costOfPlan(p, resolver).costKop).toBe(9000 + 100);
  });

  it("вложенная заготовка разворачивается в сырьё: сироп 20 мл → сахар 12 г + вода 10 мл, упаковка заготовки в себестоимости", () => {
    const withSyrup: TechCard = { ...cappuccino, ingredients: [...cappuccino.ingredients, { itemId: "syrup", qtyMilli: 20 }] };
    const p = planConsumption(withSyrup, 1000, resolver);
    expect(p.items.find((i) => i.itemId === "syrup")).toBeUndefined();
    expect(qtyOf(p, "sugar")).toBe(12);
    expect(qtyOf(p, "water")).toBe(10);
    expect(p.extraCostKop).toBe(20); // 1000 коп за литр × 0,02 л
    expect(costOfPlan(p, resolver).costKop).toBe(2700 + 1620 + 800 + 96 + 1 + 20);
  });

  it("заготовка без техкарты и цикл не ломают расчёт: списываются как обычные позиции, с предупреждением", () => {
    const card: TechCard = { ...cappuccino, ingredients: [{ itemId: "ghost", qtyMilli: 50 }, { itemId: "loop", qtyMilli: 100 }] };
    const p = planConsumption(card, 1000, resolver);
    expect(qtyOf(p, "ghost")).toBe(50);
    expect(p.warnings.length).toBe(2);
    expect(p.items.some((i) => i.itemId === "loop")).toBe(true);
  });

  it("цена не задана у части позиций — себестоимость неполная, но считается; нигде нет цен — null", () => {
    const partial: Resolver = { ...resolver, item: (id) => (id === "milk" ? { ...items.milk, costKop: null } : items[id]) };
    const c = costOfPlan(planConsumption(cappuccino, 1000, partial), partial);
    expect(c.costKop).toBe(2700 + 800);
    expect(c.missingCost).toEqual(["Молоко"]);
    const none: Resolver = { ...resolver, item: (id) => ({ ...items[id], costKop: null }) };
    expect(costOfPlan(planConsumption(cappuccino, 1000, none), none).costKop).toBeNull();
  });
});

describe("точка подключения модификаторов", () => {
  it("замена молока, добавка и размер добавляют/заменяют сырьё без изменения техкарты", () => {
    const base = planConsumption(cappuccino, 2000, resolver).items; // 2 напитка
    const oat = applyModifiers(base, [{ replace: [{ fromItemId: "milk", toItemId: "oat" }] }], 2);
    expect(oat.find((l) => l.itemId === "milk")).toBeUndefined();
    expect(oat.find((l) => l.itemId === "oat")?.qtyMilli).toBe(360);
    const big = applyModifiers(base, [{ scaleBp: 15000 }], 2);
    expect(big.find((l) => l.itemId === "beans")?.qtyMilli).toBe(54);
    const syr = applyModifiers(base, [{ add: [{ itemId: "syrup", qtyMilli: 20 }] }, { remove: ["cup"] }], 2);
    expect(syr.find((l) => l.itemId === "syrup")?.qtyMilli).toBe(40);
    expect(syr.find((l) => l.itemId === "cup")).toBeUndefined();
  });

  it("модификаторы проходят через planConsumption и разворачиваются вместе с заготовками", () => {
    const p = planConsumption(cappuccino, 1000, resolver, [{ add: [{ itemId: "syrup", qtyMilli: 20 }] }]);
    expect(qtyOf(p, "sugar")).toBe(12);
  });
});

describe("возврат сырья", () => {
  const sold = [{ itemId: "beans", qtyMilli: 54 }, { itemId: "milk", qtyMilli: 540 }, { itemId: "cup", qtyMilli: 3000 }];
  it("возврат одного из трёх — треть расхода; последний забирает остаток без расхождений округления", () => {
    const first = proportionalReturn(sold, 3000, [], 1000, 0);
    expect(first).toEqual([{ itemId: "beans", qtyMilli: 18 }, { itemId: "milk", qtyMilli: 180 }, { itemId: "cup", qtyMilli: 1000 }]);
    const second = proportionalReturn(sold, 3000, first, 1000, 1000);
    expect(second.find((l) => l.itemId === "cup")?.qtyMilli).toBe(1000);
    const last = proportionalReturn(sold, 3000, [...first, ...second], 1000, 2000);
    const total = (id: string) => [first, second, last].flat().filter((l) => l.itemId === id).reduce((a, l) => a + l.qtyMilli, 0);
    expect(total("beans")).toBe(54);
    expect(total("milk")).toBe(540);
    expect(total("cup")).toBe(3000);
  });

  it("не возвращает больше проданного", () => {
    const r = proportionalReturn([{ itemId: "x", qtyMilli: 10 }], 1000, [{ itemId: "x", qtyMilli: 10 }], 1000, 1000);
    expect(r).toEqual([]);
  });
});

describe("складские остатки: новые типы движений", () => {
  it("списание по продаже уменьшает остаток (в том числе в минус), возврат увеличивает", () => {
    expect(movementSign("SALE_CONSUMPTION")).toBe(-1);
    expect(movementSign("SALE_RETURN")).toBe(1);
    const b = balances([
      { type: "RECEIPT", warehouseId: "w", toWarehouseId: null, itemId: "i", qtyMilli: 100 },
      { type: "SALE_CONSUMPTION", warehouseId: "w", toWarehouseId: null, itemId: "i", qtyMilli: 180 },
      { type: "SALE_RETURN", warehouseId: "w", toWarehouseId: null, itemId: "i", qtyMilli: 20 },
    ]);
    expect(b.get("w:i")).toBe(-60);
  });
});
