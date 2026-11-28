import { describe, expect, it } from "vitest";
import {
  defaultSelection, effectiveMin, effectsOf, isSilent, lineNameWith, MAX_LINE_NAME, modifiersLabel, selectedOptions, selectionKey, unitPriceWith, validateSelection,
  type ModGroup,
} from "@/lib/pos/modifiers";
import { OfflineQueue, type QueueStorage } from "@/lib/pos/offline-queue";
import { planConsumption, type ItemInfo, type Resolver, type TechCard } from "@/lib/calc/consumption";

const milk: ModGroup = {
  id: "g-milk", name: "Молоко", required: true, minSelect: 1, maxSelect: 1,
  options: [
    { id: "m-cow", name: "обычное", priceDeltaKop: 0, isDefault: true },
    { id: "m-oat", name: "овсяное", priceDeltaKop: 6000, isDefault: false, effect: { replace: [{ fromItemId: "cow", toItemId: "oat" }] } },
    { id: "m-lf", name: "безлактозное", priceDeltaKop: 4000, isDefault: false },
  ],
};
const syrup: ModGroup = {
  id: "g-syr", name: "Сироп", required: false, minSelect: 0, maxSelect: 2,
  options: [
    { id: "s-van", name: "ванильный сироп", priceDeltaKop: 4000, isDefault: false, effect: { add: [{ itemId: "syr-van", qtyMilli: 15 }] } },
    { id: "s-car", name: "карамельный сироп", priceDeltaKop: 4000, isDefault: false },
    { id: "s-nut", name: "сироп лесной орех", priceDeltaKop: 4000, isDefault: false },
  ],
};
const extra: ModGroup = { id: "g-ex", name: "Дополнительно", required: false, minSelect: 0, maxSelect: 1, options: [{ id: "x-shot", name: "доп. шот", priceDeltaKop: 5000, isDefault: false, effect: { add: [{ itemId: "beans", qtyMilli: 18 }] } }] };
const groups = [milk, syrup, extra];

describe("модификаторы: правила выбора", () => {
  it("значения по умолчанию выбраны заранее; обязательная группа без выбора — ошибка", () => {
    expect(defaultSelection(groups)).toEqual(["m-cow"]);
    expect(validateSelection(groups, ["m-cow"])).toBeNull();
    expect(validateSelection(groups, [])).toBe("Выберите вариант: «Молоко»");
  });
  it("минимум обязательной группы не меньше одного; максимум и дубли проверяются", () => {
    expect(effectiveMin({ required: true, minSelect: 0, maxSelect: 2 })).toBe(1);
    expect(effectiveMin({ required: false, minSelect: 0, maxSelect: 2 })).toBe(0);
    expect(effectiveMin({ required: true, minSelect: 5, maxSelect: 2 })).toBe(2);
    expect(validateSelection(groups, ["m-cow", "m-oat"])).toBe("«Молоко»: не больше 1");
    expect(validateSelection(groups, ["m-cow", "s-van", "s-car", "s-nut"])).toBe("«Сироп»: не больше 2");
    expect(validateSelection(groups, ["m-cow", "s-van", "s-car"])).toBeNull();
    expect(validateSelection(groups, ["m-cow", "m-cow"])).toBe("Модификатор выбран дважды");
    expect(validateSelection(groups, ["m-cow", "чужой"])).toMatch(/не относится к этому товару/);
  });
});

describe("модификаторы: цена и название строки", () => {
  it("цена строки включает надбавки: капучино 250 ₽ на овсяном с ванилью — 350 ₽", () => {
    const opts = selectedOptions(groups, ["m-oat", "s-van"]);
    expect(unitPriceWith(25_000, opts)).toBe(35_000);
    expect(unitPriceWith(25_000, selectedOptions(groups, ["m-cow"]))).toBe(25_000);
    expect(unitPriceWith(25_000, selectedOptions(groups, ["m-lf", "s-van", "s-car", "x-shot"]))).toBe(25_000 + 4000 + 4000 + 4000 + 5000);
  });
  it("в названии перечислены добавки, «обычное» (по умолчанию, 0 ₽, без влияния на состав) не пишется", () => {
    expect(isSilent(milk.options[0])).toBe(true);
    expect(isSilent(milk.options[1])).toBe(false);
    expect(lineNameWith("Капучино 300 мл", selectedOptions(groups, ["m-cow"]))).toBe("Капучино 300 мл");
    expect(lineNameWith("Капучино 300 мл", selectedOptions(groups, ["m-oat", "s-van"]))).toBe("Капучино 300 мл (овсяное, ванильный сироп)");
    expect(modifiersLabel(selectedOptions(groups, ["m-oat", "x-shot"]))).toBe("овсяное +60 ₽ · доп. шот +50 ₽");
  });
  it("название позиции в чеке не длиннее 128 символов (54-ФЗ, тег 1030)", () => {
    const long = lineNameWith("Очень длинное название напитка ".repeat(3), selectedOptions(groups, ["m-oat", "s-van", "s-car", "x-shot"]));
    expect(long.length).toBeLessThanOrEqual(MAX_LINE_NAME);
  });
  it("одинаковые наборы дают один ключ независимо от порядка", () => {
    expect(selectionKey(["b", "a"])).toBe(selectionKey(["a", "b"]));
    expect(selectionKey([])).toBe("");
  });
});

describe("модификаторы: влияние на расход сырья", () => {
  const items = new Map<string, ItemInfo>([
    ["beans", { id: "beans", name: "Зёрна", unit: "кг", costKop: 160_000, semiRecipeFamilyId: null }],
    ["cow", { id: "cow", name: "Молоко", unit: "л", costKop: 9_500, semiRecipeFamilyId: null }],
    ["oat", { id: "oat", name: "Овсяное", unit: "л", costKop: 21_000, semiRecipeFamilyId: null }],
    ["cup", { id: "cup", name: "Стакан", unit: "шт", costKop: 600, semiRecipeFamilyId: null }],
    ["syr-van", { id: "syr-van", name: "Сироп ванильный", unit: "л", costKop: null, semiRecipeFamilyId: "fam-syr" }],
    ["sugar", { id: "sugar", name: "Сахар", unit: "кг", costKop: 7_500, semiRecipeFamilyId: null }],
  ]);
  const syrupCard: TechCard = { yieldQty: 1, lossBp: null, packagingCostKop: null, directCostKop: null, ingredients: [{ itemId: "sugar", qtyMilli: 600 }] };
  const r: Resolver = { cardOfFamily: (f) => (f === "fam-syr" ? syrupCard : null), item: (id) => items.get(id) };
  const cap: TechCard = { yieldQty: 1, lossBp: null, packagingCostKop: null, directCostKop: null, ingredients: [{ itemId: "beans", qtyMilli: 18 }, { itemId: "cow", qtyMilli: 180 }, { itemId: "cup", qtyMilli: 1000 }] };
  const qty = (p: ReturnType<typeof planConsumption>, id: string) => p.items.find((i) => i.itemId === id)?.qtyMilli ?? 0;

  it("овсяное молоко заменяет обычное в том же объёме; сироп добавляется и разворачивается в сахар; доп. шот добавляет кофе", () => {
    const opts = selectedOptions(groups, ["m-oat", "s-van", "x-shot"]);
    const p = planConsumption(cap, 2000, r, effectsOf(opts));
    expect(qty(p, "cow")).toBe(0);
    expect(qty(p, "oat")).toBe(360);
    expect(qty(p, "beans")).toBe(2 * 18 + 2 * 18);
    expect(qty(p, "sugar")).toBe(Math.round(2 * 15 * 0.6)); // 30 мл сиропа × 600 г/л
    expect(qty(p, "cup")).toBe(2000);
  });
  it("без модификаторов расход как по техкарте", () => {
    const p = planConsumption(cap, 1000, r, effectsOf(selectedOptions(groups, ["m-cow"])));
    expect(qty(p, "cow")).toBe(180);
    expect(qty(p, "oat")).toBe(0);
  });
});

describe("офлайн-очередь кассы несёт модификаторы", () => {
  it("модификаторы строк чека сохраняются в очереди и приходят в том же виде", async () => {
    const mem = new Map<string, string>();
    const storage: QueueStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v), removeItem: (k) => void mem.delete(k) };
    const q = new OfflineQueue<{ lines: { productId: string; priceKop: number; modifierIds: string[] }[] }>(storage, "test");
    const payload = { lines: [{ productId: "cap", priceKop: 35_000, modifierIds: ["m-oat", "s-van"] }] };
    q.add({ clientId: "c1", payload });
    const sent: unknown[] = [];
    // новый экземпляр очереди читает данные из хранилища (как после перезагрузки кассы)
    const r = await new OfflineQueue<typeof payload>(storage, "test").flush(async (item) => { sent.push(item.payload); return "sent"; });
    expect(r.sent).toBe(1);
    expect(sent[0]).toEqual(payload);
  });
});
