/**
 * Демо-данные кассы: цвета плиток, штрихкоды, весовые товары, остатки готовой продукции и PIN демо-кассиров.
 * Только для демо-базы (DEMO_DATA=1). Повторный запуск ничего не дублирует.
 *
 *   DEMO_DATA=1 npx tsx prisma/demo-pos.ts
 */
import "dotenv/config";
import bcrypt from "bcryptjs";
import { db } from "../src/server/db";
import { todayMsk } from "../src/lib/dates";

const COLORS: Record<string, string> = {
  "Ремесленный хлеб": "rye", "Выпечка": "wheat", "Пироги": "cocoa", "Киши": "olive", "Сэндвичи": "mint", "Кондитерские изделия": "berry", "Напитки": "sky",
};

export function ean13(base12: string): string {
  const d = base12.split("").map(Number);
  const sum = d.reduce((a, x, i) => a + x * (i % 2 === 0 ? 1 : 3), 0);
  return base12 + String((10 - (sum % 10)) % 10);
}

const WEIGHTED: [string, string, string, number, number][] = [
  // PLU (артикул), название, категория, цена ₽/кг, себестоимость ₽/кг
  ["00013", "Печенье овсяное (весовое)", "Кондитерские изделия", 890, 290],
  ["00014", "Пряники медовые (весовые)", "Кондитерские изделия", 760, 240],
];

/** Остатки на витрине для демо подсказок «Заканчивается»: на эти позиции оставляем мало штук. */
const SHOWCASE_LOW: Record<string, number> = { "Эклер ванильный": 3, "Круассан миндальный": 2 };

const PINS: [string, string][] = [["anna@demo.hlebno.local", "2468"], ["marina@demo.hlebno.local", "1357"]];

async function main() {
  if (process.env.DEMO_DATA !== "1") throw new Error("Только для демо-базы: запустите с DEMO_DATA=1");
  const entity = await db.legalEntity.findFirstOrThrow({ orderBy: { createdAt: "asc" } });
  const outlet = await db.outlet.findFirstOrThrow({ where: { legalEntityId: entity.id }, orderBy: { createdAt: "asc" } });
  const wh = (await db.warehouse.findFirst({ where: { outletId: outlet.id, isArchived: false } })) ?? (await db.warehouse.create({ data: { legalEntityId: entity.id, outletId: outlet.id, name: "Склад пекарни" } }));
  const cats = Object.fromEntries((await db.productCategory.findMany()).map((c) => [c.name, c.id]));

  for (const [sku, name, cat, price, cost] of WEIGHTED) {
    if (await db.product.findFirst({ where: { OR: [{ sku }, { prevSku: sku }] } })) continue;
    await db.product.create({ data: { sku, name, categoryId: cats[cat], priceKop: BigInt(price * 100), manualCostKop: BigInt(cost * 100), unit: "кг", isWeighted: true, isActive: true, shelfLifeHours: 720 } });
  }

  // Большой капучино — для подсказки «предложите размер больше».
  const small = await db.product.findFirst({ where: { name: "Капучино 300 мл" } });
  if (small && !(await db.product.findFirst({ where: { OR: [{ sku: "00015" }, { prevSku: "00015" }] } }))) {
    await db.product.create({ data: { sku: "00015", name: "Капучино 400 мл", categoryId: small.categoryId, priceKop: (small.priceKop ?? BigInt(0)) + BigInt(6000), manualCostKop: small.manualCostKop, unit: small.unit, isActive: true, shelfLifeHours: small.shelfLifeHours, outletIds: small.outletIds } });
  }

  const products = await db.product.findMany({ where: { isActive: true }, include: { category: true, stockItem: true }, orderBy: { sku: "asc" } });
  let i = 0;
  for (const p of products) {
    i++;
    await db.product.update({
      where: { id: p.id },
      data: { posColor: p.posColor ?? COLORS[p.category?.name ?? ""] ?? null, barcode: p.barcode ?? (p.isWeighted ? null : ean13(`46071230${String(i).padStart(4, "0")}`)) },
    });
    if (!p.stockItem) {
      const item = await db.stockItem.create({ data: { name: `${p.name} (готовая продукция)`, kind: "FINISHED", unit: p.isWeighted ? "кг" : "шт", productId: p.id, costKop: p.manualCostKop } });
      await db.stockMovement.create({ data: { legalEntityId: entity.id, warehouseId: wh.id, itemId: item.id, type: "PRODUCTION_IN", qtyMilli: p.isWeighted ? 8_000 : 60_000, date: new Date(`${todayMsk()}T00:00:00.000Z`), reason: "Выпуск за день (демо)" } });
    }
  }

  for (const [name, left] of Object.entries(SHOWCASE_LOW)) {
    const item = await db.stockItem.findFirst({ where: { product: { name }, kind: "FINISHED" } });
    if (!item || (await db.stockMovement.findFirst({ where: { itemId: item.id, reason: "Витрина (демо)" } }))) continue;
    const agg = await db.stockMovement.groupBy({ by: ["type"], where: { itemId: item.id, warehouseId: wh.id }, _sum: { qtyMilli: true } });
    const onHand = agg.reduce((a, g) => a + (["RECEIPT", "PRODUCTION_IN", "ADJUSTMENT"].includes(g.type) ? 1 : -1) * (g._sum.qtyMilli ?? 0), 0);
    const delta = left * 1000 - onHand;
    if (delta < 0) await db.stockMovement.create({ data: { legalEntityId: entity.id, warehouseId: wh.id, itemId: item.id, type: "ADJUSTMENT", qtyMilli: delta, date: new Date(), reason: "Витрина (демо)" } });
  }

  for (const [email, pin] of PINS) {
    const u = await db.user.findUnique({ where: { email } });
    if (u && !u.posPinHash) await db.user.update({ where: { id: u.id }, data: { posPinHash: await bcrypt.hash(pin, 10) } });
  }
  console.log(`Касса: ${products.length} товаров с цветами и штрихкодами, остатки на «${wh.name}», PIN демо-кассиров.`);
}

main()
  .then(() => db.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await db.$disconnect();
    process.exit(1);
  });
