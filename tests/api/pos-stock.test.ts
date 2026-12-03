import { beforeAll, describe, expect, it } from "vitest";
import { ownerClient, terminalSeller, userClient, type Client } from "../support/api";
import { db } from "@/server/db";
import { randomUUID } from "node:crypto";

let entityId: string;
let owner: Client;

const uid = () => randomUUID();

async function setup() {
  const tag = Math.random().toString(36).slice(2, 7);
  const outlet = await db.outlet.create({ data: { legalEntityId: entityId, name: `Витрина-${tag}`, city: "Санкт-Петербург", status: "OPEN" } });
  const wh = await db.warehouse.create({ data: { legalEntityId: entityId, outletId: outlet.id, name: `Склад ${tag}` } });
  const cat = await db.productCategory.create({ data: { name: `Остатки ${tag}` } });
  const bread = await db.product.create({ data: { name: `Багет ${tag}`, priceKop: BigInt(16000), categoryId: cat.id, unit: "шт", outletIds: [outlet.id] } });
  const cheese = await db.product.create({ data: { name: `Сыр без карточки ${tag}`, priceKop: BigInt(120000), unit: "кг", isWeighted: true, categoryId: cat.id, outletIds: [outlet.id] } });
  const cookie = await db.product.create({ data: { name: `Печенье ${tag}`, priceKop: BigInt(89000), unit: "кг", isWeighted: true, categoryId: cat.id, outletIds: [outlet.id] } });
  const coffee = await db.product.create({ data: { name: `Капучино ${tag}`, priceKop: BigInt(25000), categoryId: cat.id, writeOffMode: "TECH_CARD", outletIds: [outlet.id] } });
  const gone = await db.product.create({ data: { name: `Эклер ${tag}`, priceKop: BigInt(18000), categoryId: cat.id, outletIds: [outlet.id] } });
  const breadItem = await db.stockItem.create({ data: { name: `Багет ${tag} (готовая)`, kind: "FINISHED", unit: "шт", productId: bread.id, costKop: BigInt(5000), minQtyMilli: 5_000 } });
  const cookieItem = await db.stockItem.create({ data: { name: `Печенье ${tag} (готовая)`, kind: "FINISHED", unit: "кг", productId: cookie.id, costKop: BigInt(20000) } });
  const coffeeItem = await db.stockItem.create({ data: { name: `Капучино ${tag} (готовая)`, kind: "FINISHED", unit: "шт", productId: coffee.id, costKop: BigInt(8000) } });
  const goneItem = await db.stockItem.create({ data: { name: `Эклер ${tag} (готовая)`, kind: "FINISHED", unit: "шт", productId: gone.id, costKop: BigInt(6000) } });
  await db.stockMovement.createMany({
    data: [
      { legalEntityId: entityId, warehouseId: wh.id, itemId: breadItem.id, type: "PRODUCTION_IN", qtyMilli: 20_000, date: new Date() },
      { legalEntityId: entityId, warehouseId: wh.id, itemId: cookieItem.id, type: "PRODUCTION_IN", qtyMilli: 3_400, date: new Date() },
      { legalEntityId: entityId, warehouseId: wh.id, itemId: coffeeItem.id, type: "PRODUCTION_IN", qtyMilli: 10_000, date: new Date() },
    ],
  });
  return { outlet, wh, bread, cheese, cookie, coffee, gone, breadItem, cookieItem, coffeeItem, goneItem };
}

beforeAll(async () => {
  entityId = (await db.legalEntity.findFirstOrThrow()).id;
  owner = await ownerClient();
});

describe("касса: остатки на плитках", () => {
  it("каталог и /pos/stock отдают остаток витрины одним ответом; напиток по техкарте без метки", async () => {
    const s = await setup();
    const cat = await owner.call("GET", `/pos/catalog?outletId=${s.outlet.id}`);
    expect(cat.status).toBe(200);
    const byName = Object.fromEntries((cat.data.products as { name: string; stock: { onHandMilli: number; unit: string; minQtyMilli: number | null } | null }[]).map((p) => [p.name, p.stock]));
    expect(byName[s.bread.name]).toEqual({ onHandMilli: 20_000, unit: "шт", minQtyMilli: 5_000 });
    expect(byName[s.cookie.name]).toEqual({ onHandMilli: 3_400, unit: "кг", minQtyMilli: null });
    expect(byName[s.gone.name]).toEqual({ onHandMilli: 0, unit: "шт", minQtyMilli: null });
    expect(byName[s.cheese.name]).toBeNull();
    expect(byName[s.coffee.name]).toBeNull();

    const stock = await owner.call("GET", `/pos/stock?outletId=${s.outlet.id}`);
    expect(stock.status).toBe(200);
    expect(stock.data.warehouseId).toBe(s.wh.id);
    const rows = Object.fromEntries((stock.data.products as { productId: string; onHandMilli: number; isWeighted: boolean }[]).map((r) => [r.productId, r]));
    expect(rows[s.bread.id].onHandMilli).toBe(20_000);
    expect(rows[s.cookie.id]).toMatchObject({ onHandMilli: 3_400, isWeighted: true, unit: "кг" });
    expect(rows[s.gone.id].onHandMilli).toBe(0);
    expect(rows[s.coffee.id]).toBeUndefined();
    expect(rows[s.cheese.id]).toBeUndefined();
  });

  it("продажа уменьшает остаток; продажа при нулевом остатке не блокируется", async () => {
    const s = await setup();
    const seller = await terminalSeller(s.outlet.id);
    const opened = await seller.c.call("POST", "/pos/shifts", { outletId: s.outlet.id, openingCashKop: 500_000 });
    expect(opened.status).toBe(201);
    const sale = await seller.c.call("POST", "/pos/receipts", {
      clientId: uid(), outletId: s.outlet.id, tenderedKop: 50_000,
      lines: [{ productId: s.bread.id, qtyMilli: 2_000, priceKop: 16000 }],
    });
    expect(sale.status).toBe(201);
    const after = await owner.call("GET", `/pos/stock?outletId=${s.outlet.id}`);
    expect(after.data.products.find((r: { productId: string }) => r.productId === s.bread.id).onHandMilli).toBe(18_000);

    const zero = await seller.c.call("POST", "/pos/receipts", {
      clientId: uid(), outletId: s.outlet.id, tenderedKop: 50_000,
      lines: [{ productId: s.gone.id, qtyMilli: 1_000, priceKop: 18000 }],
    });
    expect(zero.status).toBe(201);
    const gone = await owner.call("GET", `/pos/stock?outletId=${s.outlet.id}`);
    expect(gone.data.products.find((r: { productId: string }) => r.productId === s.gone.id).onHandMilli).toBe(-1_000);
  });

  it("без склада точки остатков нет; чужое юрлицо и без права — 403", async () => {
    const tag = Math.random().toString(36).slice(2, 7);
    const outlet = await db.outlet.create({ data: { legalEntityId: entityId, name: `Без склада ${tag}`, city: "Санкт-Петербург", status: "OPEN" } });
    const cat = await db.productCategory.create({ data: { name: `Пусто ${tag}` } });
    const p = await db.product.create({ data: { name: `Булка ${tag}`, priceKop: BigInt(10000), categoryId: cat.id, outletIds: [outlet.id] } });
    await db.stockItem.create({ data: { name: `Булка ${tag}`, kind: "FINISHED", unit: "шт", productId: p.id } });
    const stock = await owner.call("GET", `/pos/stock?outletId=${outlet.id}`);
    expect(stock.status).toBe(200);
    expect(stock.data.warehouseId).toBeNull();
    expect(stock.data.products).toEqual([]);
    const catalog = await owner.call("GET", `/pos/catalog?outletId=${outlet.id}`);
    expect(catalog.data.products.find((x: { id: string }) => x.id === p.id).stock).toBeNull();

    expect((await owner.call("GET", "/pos/stock")).status).toBe(400);
    const baker = await userClient("BAKER", { entities: [entityId] });
    expect((await baker.c.call("GET", `/pos/stock?outletId=${outlet.id}`)).status).toBe(403);
    const stranger = await userClient("SELLER", { entities: [] });
    expect((await stranger.c.call("GET", `/pos/stock?outletId=${outlet.id}`)).status).toBe(403);
  });
});
