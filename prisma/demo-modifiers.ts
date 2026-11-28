/**
 * Демо-данные: модификаторы кофейных напитков (молоко, сироп, дополнительный шот).
 * Придуманные группы и цены, сырьё на складе точки. Только для демо-базы (DEMO_DATA=1).
 * Повторный запуск ничего не дублирует, существующие данные не удаляются.
 *
 *   DEMO_DATA=1 npx tsx prisma/demo-modifiers.ts
 */
import "dotenv/config";
import { db } from "../src/server/db";

const BEANS = "Кофе в зёрнах, бленд «Хлебно»", MILK = "Молоко 3,2%";
const NEW_ITEMS = [
  { name: "Молоко овсяное", unit: "л", costKop: 21_000, stockMilli: 20_000 },
  { name: "Молоко безлактозное", unit: "л", costKop: 14_000, stockMilli: 20_000 },
  { name: "Сироп карамельный", unit: "л", costKop: 85_000, stockMilli: 3_000 },
  { name: "Сироп лесной орех", unit: "л", costKop: 90_000, stockMilli: 3_000 },
];
const MILK_PRODUCTS = ["Капучино 300 мл", "Капучино 400 мл", "Латте 300 мл", "Латте ванильный 300 мл"];
const ALL_COFFEE = [...MILK_PRODUCTS, "Американо 300 мл"];

async function main() {
  if (process.env.DEMO_DATA !== "1") throw new Error("Только для демо-базы: запустите с DEMO_DATA=1");
  const entity = await db.legalEntity.findFirstOrThrow({ orderBy: { createdAt: "asc" } });
  const outlet = await db.outlet.findFirstOrThrow({ where: { legalEntityId: entity.id }, orderBy: { createdAt: "asc" } });
  const wh = await db.warehouse.findFirstOrThrow({ where: { outletId: outlet.id, isArchived: false }, orderBy: { createdAt: "asc" } });
  const today = new Date(`${new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" })}T00:00:00.000Z`);

  const id = new Map<string, string>();
  for (const it of NEW_ITEMS) {
    const found = await db.stockItem.findFirst({ where: { name: it.name } });
    const row = found ?? (await db.stockItem.create({ data: { name: it.name, kind: "RAW", unit: it.unit, costKop: BigInt(it.costKop) } }));
    id.set(it.name, row.id);
    if (!found) await db.stockMovement.create({ data: { legalEntityId: entity.id, warehouseId: wh.id, itemId: row.id, type: "RECEIPT", qtyMilli: it.stockMilli, unitCostKop: BigInt(it.costKop), date: today, reason: "Поставка (демо)" } });
  }
  for (const n of [BEANS, MILK, "Сироп ванильный"]) id.set(n, (await db.stockItem.findFirstOrThrow({ where: { name: n } })).id);

  const products = async (names: string[]) => (await db.product.findMany({ where: { name: { in: names } }, select: { id: true } })).map((p) => p.id);
  type Opt = { name: string; price: number; isDefault?: boolean; effect?: object };
  const groups: { name: string; required: boolean; min: number; max: number; sort: number; products: string[]; options: Opt[] }[] = [
    {
      name: "Молоко", required: true, min: 1, max: 1, sort: 10, products: MILK_PRODUCTS,
      options: [
        { name: "обычное", price: 0, isDefault: true },
        { name: "овсяное", price: 6_000, effect: { replace: [{ fromItemId: id.get(MILK), toItemId: id.get("Молоко овсяное"), factorBp: 10000 }] } },
        { name: "безлактозное", price: 4_000, effect: { replace: [{ fromItemId: id.get(MILK), toItemId: id.get("Молоко безлактозное"), factorBp: 10000 }] } },
      ],
    },
    {
      name: "Сироп", required: false, min: 0, max: 2, sort: 20, products: ALL_COFFEE,
      options: [
        { name: "ванильный сироп", price: 4_000, effect: { add: [{ itemId: id.get("Сироп ванильный"), qtyMilli: 15 }] } },
        { name: "карамельный сироп", price: 4_000, effect: { add: [{ itemId: id.get("Сироп карамельный"), qtyMilli: 15 }] } },
        { name: "сироп лесной орех", price: 4_000, effect: { add: [{ itemId: id.get("Сироп лесной орех"), qtyMilli: 15 }] } },
      ],
    },
    { name: "Дополнительно", required: false, min: 0, max: 1, sort: 30, products: ALL_COFFEE, options: [{ name: "доп. шот", price: 5_000, effect: { add: [{ itemId: id.get(BEANS), qtyMilli: 18 }] } }] },
  ];

  let created = 0;
  for (const g of groups) {
    let row = await db.modifierGroup.findFirst({ where: { name: g.name } });
    if (!row) {
      created++;
      row = await db.modifierGroup.create({
        data: {
          name: g.name, required: g.required, minSelect: g.min, maxSelect: g.max, sortOrder: g.sort,
          options: { create: g.options.map((o, i) => ({ name: o.name, priceDeltaKop: BigInt(o.price), isDefault: !!o.isDefault, sortOrder: i * 10, effect: o.effect ?? undefined })) },
        },
      });
    }
    for (const productId of await products(g.products)) {
      await db.productModifierGroup.upsert({ where: { productId_groupId: { productId, groupId: row.id } }, update: {}, create: { productId, groupId: row.id, sortOrder: g.sort } });
    }
  }
  console.log(`Модификаторы: создано групп ${created}, привязки к напиткам проверены, сырьё на складе «${wh.name}».`);
}

main().then(() => db.$disconnect()).catch(async (e) => { console.error(e); await db.$disconnect(); process.exit(1); });
