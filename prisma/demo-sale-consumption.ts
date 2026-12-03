/**
 * Демо-данные: кофейные напитки списываются по техкарте при продаже.
 * Придуманные рецептуры (зёрна 18 г, молоко 180 мл, стакан и крышка), сырьё на складе точки, заготовка «Сироп ванильный».
 * Только для демо-базы (DEMO_DATA=1). Повторный запуск ничего не дублирует. Существующие данные не удаляются:
 * складские позиции «готовая продукция» кофейных напитков уходят в архив, их движения сохраняются.
 *
 *   DEMO_DATA=1 npx tsx prisma/demo-sale-consumption.ts
 */
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { db } from "../src/server/db";

function ean13(base12: string): string {
  const d = base12.split("").map(Number);
  const sum = d.reduce((a, x, i) => a + x * (i % 2 === 0 ? 1 : 3), 0);
  return base12 + String((10 - (sum % 10)) % 10);
}

type Item = { name: string; kind: "RAW" | "PACKAGING"; unit: string; costKop: number; stockMilli: number };
const ITEMS: Item[] = [
  { name: "Кофе в зёрнах, бленд «Хлебно»", kind: "RAW", unit: "кг", costKop: 160_000, stockMilli: 8_000 },
  { name: "Молоко 3,2%", kind: "RAW", unit: "л", costKop: 9_500, stockMilli: 40_000 },
  { name: "Вода фильтрованная", kind: "RAW", unit: "л", costKop: 500, stockMilli: 40_000 },
  { name: "Ванильный экстракт", kind: "RAW", unit: "л", costKop: 180_000, stockMilli: 1_000 },
  { name: "Стакан бумажный 300 мл", kind: "PACKAGING", unit: "шт", costKop: 600, stockMilli: 400_000 },
  { name: "Стакан бумажный 400 мл", kind: "PACKAGING", unit: "шт", costKop: 750, stockMilli: 200_000 },
  { name: "Крышка для стакана", kind: "PACKAGING", unit: "шт", costKop: 300, stockMilli: 600_000 },
];

/** Новые напитки (названия существующих «Капучино 300/400 мл» не трогаем, только режим и рецептура). */
const NEW_DRINKS = [
  { sku: "00016", name: "Латте 300 мл", priceKop: 24_000 },
  { sku: "00017", name: "Американо 300 мл", priceKop: 16_000 },
  { sku: "00018", name: "Латте ванильный 300 мл", priceKop: 27_000 },
];

// Состав: [позиция, количество в тысячных единицы учёта: 18 г кофе = 18 при единице «кг»]
const BEANS = "Кофе в зёрнах, бленд «Хлебно»", MILK = "Молоко 3,2%", WATER = "Вода фильтрованная", CUP3 = "Стакан бумажный 300 мл", CUP4 = "Стакан бумажный 400 мл", LID = "Крышка для стакана";
const SYRUP = "Сироп ванильный";
const RECIPES: { product: string; ingredients: [string, number][] }[] = [
  { product: "Капучино 300 мл", ingredients: [[BEANS, 18], [MILK, 180], [CUP3, 1000], [LID, 1000]] },
  { product: "Капучино 400 мл", ingredients: [[BEANS, 22], [MILK, 240], [CUP4, 1000], [LID, 1000]] },
  { product: "Латте 300 мл", ingredients: [[BEANS, 18], [MILK, 240], [CUP3, 1000], [LID, 1000]] },
  { product: "Американо 300 мл", ingredients: [[BEANS, 18], [WATER, 250], [CUP3, 1000], [LID, 1000]] },
  { product: "Латте ванильный 300 мл", ingredients: [[BEANS, 18], [MILK, 240], [SYRUP, 20], [CUP3, 1000], [LID, 1000]] },
];

async function main() {
  if (process.env.DEMO_DATA !== "1") throw new Error("Только для демо-базы: запустите с DEMO_DATA=1");
  const entity = await db.legalEntity.findFirstOrThrow({ orderBy: { createdAt: "asc" } });
  const outlet = await db.outlet.findFirstOrThrow({ where: { legalEntityId: entity.id }, orderBy: { createdAt: "asc" } });
  const wh = (await db.warehouse.findFirst({ where: { outletId: outlet.id, isArchived: false }, orderBy: { createdAt: "asc" } })) ?? (await db.warehouse.create({ data: { legalEntityId: entity.id, outletId: outlet.id, name: "Склад пекарни" } }));
  const today = new Date(`${new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" })}T00:00:00.000Z`);

  const items = new Map<string, string>();
  for (const it of ITEMS) {
    const found = await db.stockItem.findFirst({ where: { name: it.name } });
    const row = found ?? (await db.stockItem.create({ data: { name: it.name, kind: it.kind, unit: it.unit, costKop: BigInt(it.costKop) } }));
    items.set(it.name, row.id);
    if (!found) await db.stockMovement.create({ data: { legalEntityId: entity.id, warehouseId: wh.id, itemId: row.id, type: "RECEIPT", qtyMilli: it.stockMilli, unitCostKop: BigInt(it.costKop), date: today, reason: "Поставка (демо)" } });
  }
  const sugar = (await db.stockItem.findFirst({ where: { name: "Сахар" } })) ?? (await db.stockItem.create({ data: { name: "Сахар", kind: "RAW", unit: "кг", costKop: BigInt(7_500) } }));
  if (sugar && !(await db.stockMovement.findFirst({ where: { itemId: sugar.id, reason: "Поставка для сиропа (демо)" } }))) {
    await db.stockMovement.create({ data: { legalEntityId: entity.id, warehouseId: wh.id, itemId: sugar.id, type: "RECEIPT", qtyMilli: 3_000, unitCostKop: sugar.costKop, date: today, reason: "Поставка для сиропа (демо)" } });
  }
  if (sugar) items.set("Сахар", sugar.id);

  // Заготовка «Сироп ванильный»: 1 л = сахар 600 г + вода 500 мл + экстракт 30 мл.
  let syrupRecipe = await db.recipe.findFirst({ where: { name: SYRUP, status: "ACTIVE" } });
  if (!syrupRecipe && sugar) {
    syrupRecipe = await db.recipe.create({
      data: {
        familyId: randomUUID(), name: SYRUP, status: "ACTIVE", yieldQty: 1, notes: "Заготовка для напитков: 1 л сиропа (демо)",
        ingredients: { create: [{ itemId: sugar.id, qtyMilli: 600 }, { itemId: items.get(WATER)!, qtyMilli: 500 }, { itemId: items.get("Ванильный экстракт")!, qtyMilli: 30 }].map((x, i) => ({ ...x, sortOrder: i })) },
      },
    });
  }
  if (syrupRecipe) {
    const found = await db.stockItem.findFirst({ where: { name: SYRUP } });
    const row = found ?? (await db.stockItem.create({ data: { name: SYRUP, kind: "RAW", unit: "л", semiRecipeFamilyId: syrupRecipe.familyId } }));
    if (found && !found.semiRecipeFamilyId) await db.stockItem.update({ where: { id: found.id }, data: { semiRecipeFamilyId: syrupRecipe.familyId } });
    items.set(SYRUP, row.id);
  }

  const cappuccino = await db.product.findFirst({ where: { name: "Капучино 300 мл" } });
  let n = 0;
  for (const d of NEW_DRINKS) {
    if (await db.product.findFirst({ where: { OR: [{ sku: d.sku }, { prevSku: d.sku }] } })) continue;
    n++;
    await db.product.create({
      data: {
        sku: d.sku, name: d.name, categoryId: cappuccino?.categoryId, priceKop: BigInt(d.priceKop), unit: "шт", isActive: true, posColor: "sky",
        barcode: ean13(`46071230${d.sku.padStart(4, "0")}`), outletIds: cappuccino?.outletIds ?? [], shelfLifeHours: cappuccino?.shelfLifeHours,
      },
    });
  }

  for (const r of RECIPES) {
    const p = await db.product.findFirst({ where: { name: r.product } });
    if (!p) continue;
    await db.product.update({ where: { id: p.id }, data: { writeOffMode: "TECH_CARD" } });
    // Готовая продукция напитка больше не ведётся: позиция в архив (движения остаются в журнале).
    await db.stockItem.updateMany({ where: { productId: p.id, kind: "FINISHED" }, data: { isArchived: true } });
    if (await db.recipe.findFirst({ where: { productId: p.id, status: "ACTIVE" } })) continue;
    await db.recipe.create({
      data: {
        familyId: randomUUID(), name: r.product, productId: p.id, status: "ACTIVE", yieldQty: 1, unitWeightGrams: null,
        ingredients: { create: r.ingredients.map(([name, qtyMilli], i) => ({ itemId: items.get(name)!, qtyMilli, sortOrder: i })) },
      },
    });
  }
  console.log(`Списание по техкарте: ${RECIPES.length} напитков, ${n} новых товаров, сырьё на складе «${wh.name}».`);
}

main()
  .then(() => db.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await db.$disconnect();
    process.exit(1);
  });
