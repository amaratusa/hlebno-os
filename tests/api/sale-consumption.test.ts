import { beforeAll, describe, expect, it } from "vitest";
import { ownerClient, terminalSeller, userClient, type Client } from "../support/api";
import { db } from "@/server/db";
import { hashPassword } from "@/server/auth/password";
import { computeBalances } from "@/server/services/ops/stock";
import { randomUUID } from "node:crypto";

let entityId: string;
let owner: Client;
const uid = () => randomUUID();

/** Точка с барной стойкой: капучино по техкарте (зёрна 18 г, молоко 180 мл, стакан) + сироп-заготовка + багет со склада готовой продукции. */
async function setup(opts: { stock?: boolean; syrup?: boolean } = {}) {
  const tag = Math.random().toString(36).slice(2, 7);
  const outlet = await db.outlet.create({ data: { legalEntityId: entityId, name: `Бар-${tag}`, city: "Санкт-Петербург", status: "OPEN" } });
  const wh = await db.warehouse.create({ data: { legalEntityId: entityId, outletId: outlet.id, name: `Склад ${tag}` } });
  const cat = await db.productCategory.create({ data: { name: `Кофе ${tag}` } });
  const mk = (name: string, unit: string, cost: number, kind: "RAW" | "PACKAGING" = "RAW", extra: Record<string, unknown> = {}) =>
    db.stockItem.create({ data: { name: `${name} ${tag}`, kind, unit, costKop: BigInt(cost), ...extra } });
  const beans = await mk("Зёрна", "кг", 150_000);
  const milk = await mk("Молоко", "л", 9_000);
  const cup = await mk("Стакан", "шт", 800, "PACKAGING");
  const sugar = await mk("Сахар", "кг", 8_000);
  const water = await mk("Вода", "л", 100);
  const stockIn = async (itemId: string, qtyMilli: number) =>
    db.stockMovement.create({ data: { legalEntityId: entityId, warehouseId: wh.id, itemId, type: "RECEIPT", qtyMilli, date: new Date() } });
  if (opts.stock !== false) {
    await stockIn(beans.id, 2_000); // 1 кг = 1000 тысячных, 2000 = 2 кг
    await stockIn(milk.id, 10_000);
    await stockIn(cup.id, 100_000);
    await stockIn(sugar.id, 5_000);
    await stockIn(water.id, 10_000);
  }
  // заготовка «сироп»: 1 л = 600 г сахара + 500 мл воды
  const syrupRecipe = await db.recipe.create({
    data: { familyId: `fam-${tag}`, name: `Сироп ${tag}`, status: "ACTIVE", yieldQty: 1, ingredients: { create: [{ itemId: sugar.id, qtyMilli: 600 }, { itemId: water.id, qtyMilli: 500 }] } },
  });
  const syrup = await mk("Сироп ванильный", "л", 0, "RAW", { semiRecipeFamilyId: syrupRecipe.familyId });
  const cappuccino = await db.product.create({ data: { name: `Капучино ${tag}`, priceKop: BigInt(25_000), categoryId: cat.id, writeOffMode: "TECH_CARD", outletIds: [outlet.id] } });
  await db.recipe.create({
    data: {
      familyId: `cap-${tag}`, name: `Капучино ${tag}`, productId: cappuccino.id, status: "ACTIVE", yieldQty: 1,
      ingredients: { create: [{ itemId: beans.id, qtyMilli: 18 }, { itemId: milk.id, qtyMilli: 180 }, { itemId: cup.id, qtyMilli: 1000 }, ...(opts.syrup ? [{ itemId: syrup.id, qtyMilli: 20 }] : [])] },
    },
  });
  // у напитка может быть и складская позиция «готовая продукция» — в режиме по техкарте она не списывается
  const capFinished = await db.stockItem.create({ data: { name: `Капучино ${tag} (готовая)`, kind: "FINISHED", unit: "шт", productId: cappuccino.id, costKop: BigInt(99_999) } });
  await stockIn(capFinished.id, 50_000);
  const bread = await db.product.create({ data: { name: `Багет ${tag}`, priceKop: BigInt(16_000), categoryId: cat.id, outletIds: [outlet.id] } });
  const breadItem = await db.stockItem.create({ data: { name: `Багет ${tag} (готовая)`, kind: "FINISHED", unit: "шт", productId: bread.id, costKop: BigInt(5_000) } });
  await stockIn(breadItem.id, 20_000);
  return { tag, outlet, wh, beans, milk, cup, sugar, water, syrup, cappuccino, capFinished, bread, breadItem };
}
type S = Awaited<ReturnType<typeof setup>>;

const bal = async (s: S, itemId: string) => (await computeBalances([entityId], s.wh.id)).find((b) => b.itemId === itemId)?.qtyMilli ?? 0;
async function openShift(c: Client, outletId: string) {
  const r = await c.call("POST", "/pos/shifts", { outletId, openingCashKop: 100_000 });
  expect(r.status).toBe(201);
  return r.data.shift as { id: string; number: number };
}
const sell = (c: Client, s: S, lines: { productId: string; qtyMilli: number; priceKop: number }[], extra: Record<string, unknown> = {}) =>
  c.call("POST", "/pos/receipts", { clientId: uid(), outletId: s.outlet.id, tenderedKop: 1_000_000, lines, ...extra });
const cap = (s: S, n = 1) => ({ productId: s.cappuccino.id, qtyMilli: n * 1000, priceKop: 25_000 });

async function manager(outletId: string, pin = "4826") {
  const m = await userClient("OUTLET_MANAGER", { entities: [entityId], outletId });
  await db.user.update({ where: { id: m.user.id }, data: { posPinHash: await hashPassword(pin) } });
  return { ...m, pin };
}

beforeAll(async () => {
  entityId = (await db.legalEntity.findFirstOrThrow()).id;
  owner = await ownerClient();
  await db.integrationState.deleteMany({ where: { key: "atol" } });
});

describe("списание сырья при продаже", () => {
  it("2 капучино: сырьё списано по техкарте со склада точки, готовая продукция напитка не тронута, багет списывается как раньше", async () => {
    const s = await setup();
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const r = await sell(seller.c, s, [cap(s, 2), { productId: s.bread.id, qtyMilli: 1000, priceKop: 16_000 }]);
    expect(r.status).toBe(201);
    expect(await bal(s, s.beans.id)).toBe(2_000 - 36);
    expect(await bal(s, s.milk.id)).toBe(10_000 - 360);
    expect(await bal(s, s.cup.id)).toBe(100_000 - 2_000);
    expect(await bal(s, s.capFinished.id)).toBe(50_000);
    expect(await bal(s, s.breadItem.id)).toBe(19_000);
    const mv = await db.stockMovement.findMany({ where: { posReceiptId: r.data.receipt.id, type: "SALE_CONSUMPTION" }, orderBy: { createdAt: "asc" } });
    expect(mv).toHaveLength(3);
    expect(mv.every((m) => m.posReceiptLineId && m.reason?.startsWith("Продажа, чек"))).toBe(true);
    expect(mv.find((m) => m.itemId === s.beans.id)).toMatchObject({ qtyMilli: 36, warehouseId: s.wh.id });
    expect(Number(mv.find((m) => m.itemId === s.beans.id)!.unitCostKop)).toBe(150_000);
    // журнал показывает «списание по продаже» со ссылкой на чек
    const j = await owner.call("GET", `/stock/movements?itemId=${s.milk.id}&type=SALE_CONSUMPTION`);
    expect(j.status).toBe(200);
    expect(j.data[0]).toMatchObject({ type: "SALE_CONSUMPTION", qtyMilli: 360, posReceipt: { id: r.data.receipt.id } });
  });

  it("себестоимость строки — из цен сырья: 18 г × 1500 + 180 мл × 90 + стакан 8 ₽ = 51,20 ₽; в маржу чека попадает она, а не учётная цена готовой позиции", async () => {
    const s = await setup();
    await openShift(owner, s.outlet.id);
    const r = await sell(owner, s, [cap(s, 2)]);
    const sale = await db.sale.findUniqueOrThrow({ where: { id: r.data.receipt.saleId }, include: { lines: true } });
    expect(Number(sale.lines[0].costKop)).toBe(2 * (2_700 + 1_620 + 800));
  });

  it("вложенная заготовка: сироп 20 мл в капучино разворачивается в сахар и воду", async () => {
    const s = await setup({ syrup: true });
    await openShift(owner, s.outlet.id);
    const r = await sell(owner, s, [cap(s, 3)]);
    expect(r.status).toBe(201);
    expect(await bal(s, s.sugar.id)).toBe(5_000 - 36); // 3 × 12 г
    expect(await bal(s, s.water.id)).toBe(10_000 - 30); // 3 × 10 мл
    expect(await bal(s, s.syrup.id)).toBe(0); // сама заготовка со склада не списывается
    const sale = await db.sale.findUniqueOrThrow({ where: { id: r.data.receipt.saleId }, include: { lines: true } });
    expect(Number(sale.lines[0].costKop)).toBe(3 * (2_700 + 1_620 + 800 + 96 + 1));
  });

  it("остаток сырья уходит в минус, продажа проходит; в складском отчёте предупреждение", async () => {
    const s = await setup({ stock: false });
    await openShift(owner, s.outlet.id);
    const r = await sell(owner, s, [cap(s, 1)]);
    expect(r.status).toBe(201);
    expect(await bal(s, s.milk.id)).toBe(-180);
    const o = await owner.call("GET", "/stock");
    const neg = o.data.warnings.negative.find((n: { itemId: string }) => n.itemId === s.milk.id);
    expect(neg).toMatchObject({ qtyMilli: -180, warehouse: `Склад ${s.tag}` });
    expect(o.data.items.find((i: { id: string }) => i.id === s.milk.id).negative).toBe(true);
  });

  it("повтор чека из офлайн-очереди (тот же clientId) не списывает сырьё второй раз; офлайн-чек с прошлой датой пишется на дату продажи", async () => {
    const s = await setup();
    await openShift(owner, s.outlet.id);
    const clientId = uid();
    const soldAt = "2026-11-20T08:00:00.000Z";
    const body = { clientId, outletId: s.outlet.id, tenderedKop: 25_000, lines: [cap(s, 1)], offline: true, soldAt };
    const a = await owner.call("POST", "/pos/receipts", body);
    expect(a.status).toBe(201);
    const b = await owner.call("POST", "/pos/receipts", body);
    expect(b.data.duplicate).toBe(true);
    expect(await bal(s, s.beans.id)).toBe(2_000 - 18);
    const mv = await db.stockMovement.findMany({ where: { posReceiptId: a.data.receipt.id, type: "SALE_CONSUMPTION" } });
    expect(mv).toHaveLength(3);
    expect(mv[0].date.toISOString().slice(0, 10)).toBe("2026-11-20");
  });

  it("изделие в режиме «по техкарте» без действующей техкарты: продажа проходит, сырьё не списывается, предупреждение в отчёте", async () => {
    const s = await setup();
    await db.recipe.updateMany({ where: { productId: s.cappuccino.id }, data: { status: "ARCHIVED" } });
    await openShift(owner, s.outlet.id);
    const r = await sell(owner, s, [cap(s, 1)]);
    expect(r.status).toBe(201);
    expect(await db.stockMovement.count({ where: { posReceiptId: r.data.receipt.id } })).toBe(0);
    expect(await bal(s, s.capFinished.id)).toBe(50_000); // готовое изделие тоже не трогаем — режим «по техкарте»
    const o = await owner.call("GET", "/stock");
    expect(o.data.warnings.missingCards.map((p: { id: string }) => p.id)).toContain(s.cappuccino.id);
  });
});

describe("возврат по продаже", () => {
  it("частичные возвраты возвращают сырьё в той же доле; последний забирает остаток; себестоимость возврата — по расходу", async () => {
    const s = await setup();
    const seller = await terminalSeller(s.outlet.id);
    const m = await manager(s.outlet.id, "7391");
    await openShift(seller.c, s.outlet.id);
    const sale = await sell(seller.c, s, [cap(s, 3)]);
    const rec = sale.data.receipt;
    const lineId = rec.lines[0].id;
    expect(await bal(s, s.milk.id)).toBe(10_000 - 540);
    const ret = (qtyMilli: number) => seller.c.call("POST", `/pos/receipts/${rec.id}/refund`, { clientId: uid(), lines: [{ lineId, qtyMilli }], approval: { userId: m.user.id, pin: m.pin }, reason: "Остыл" });
    const r1 = await ret(1000);
    expect(r1.status).toBe(201);
    expect(await bal(s, s.milk.id)).toBe(10_000 - 360);
    expect(await bal(s, s.cup.id)).toBe(100_000 - 2_000);
    const back = await db.stockMovement.findMany({ where: { posReceiptId: r1.data.receipt.id } });
    expect(back.every((x) => x.type === "SALE_RETURN" && x.reason?.startsWith("Возврат покупателя"))).toBe(true);
    const retSale = await db.sale.findUniqueOrThrow({ where: { id: r1.data.receipt.saleId }, include: { lines: true } });
    expect(Number(retSale.lines[0].costKop)).toBe(2_700 + 1_620 + 800);
    expect((await ret(1000)).status).toBe(201);
    expect((await ret(1000)).status).toBe(201);
    expect(await bal(s, s.beans.id)).toBe(2_000);
    expect(await bal(s, s.milk.id)).toBe(10_000);
    expect(await bal(s, s.cup.id)).toBe(100_000);
    expect((await ret(1000)).status).toBe(400); // больше проданного вернуть нельзя
  });

  it("чек, проданный до перевода товара на техкарту, при возврате возвращает готовое изделие, а не сырьё", async () => {
    const s = await setup();
    await db.product.update({ where: { id: s.cappuccino.id }, data: { writeOffMode: "FINISHED_STOCK" } });
    const m = await manager(s.outlet.id, "5072");
    await openShift(m.c, s.outlet.id);
    const sale = await sell(m.c, s, [cap(s, 2)]);
    expect(await bal(s, s.capFinished.id)).toBe(48_000);
    expect(await bal(s, s.milk.id)).toBe(10_000);
    await db.product.update({ where: { id: s.cappuccino.id }, data: { writeOffMode: "TECH_CARD" } });
    const ref = await m.c.call("POST", `/pos/receipts/${sale.data.receipt.id}/refund`, { clientId: uid(), lines: [{ lineId: sale.data.receipt.lines[0].id, qtyMilli: 2000 }] });
    expect(ref.status).toBe(201);
    expect(await bal(s, s.capFinished.id)).toBe(50_000);
    expect(await bal(s, s.milk.id)).toBe(10_000);
  });
});

describe("предзаказ: списание при окончательном расчёте", () => {
  it("предоплата сырьё не списывает; при расчёте списывается по фактическому количеству", async () => {
    const s = await setup();
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const ord = await owner.call("POST", "/orders", {
      legalEntityId: entityId, outletId: s.outlet.id, source: "PHONE", comment: "кофе к 9:00",
      lines: [{ productId: s.cappuccino.id, name: "Капучино", qtyMilli: 4000, priceKop: 25_000 }],
    });
    expect(ord.status).toBe(201);
    const pre = await seller.c.call("POST", `/pos/orders/${ord.data.id}/prepay`, { clientId: uid(), outletId: s.outlet.id, amountKop: 50_000, tenderedKop: 50_000 });
    expect(pre.status).toBe(201);
    expect(await bal(s, s.milk.id)).toBe(10_000);
    expect(await db.stockMovement.count({ where: { type: "SALE_CONSUMPTION", warehouseId: s.wh.id } })).toBe(0);
    const st = await seller.c.call("POST", `/pos/orders/${ord.data.id}/settle`, { clientId: uid(), outletId: s.outlet.id, tenderedKop: 50_000 });
    expect(st.status).toBe(201);
    expect(await bal(s, s.milk.id)).toBe(10_000 - 720);
    expect(await bal(s, s.beans.id)).toBe(2_000 - 72);
    const mv = await db.stockMovement.findFirstOrThrow({ where: { type: "SALE_CONSUMPTION", itemId: s.milk.id, warehouseId: s.wh.id } });
    expect(mv.reason).toContain(`Заказ №${st.data.order.number}`);
    const sale = await db.sale.findUniqueOrThrow({ where: { id: st.data.receipts[0].receipt.saleId }, include: { lines: true } });
    expect(Number(sale.lines[0].costKop)).toBe(4 * (2_700 + 1_620 + 800));
    // повтор расчёта не задваивает списание
    expect(await bal(s, s.milk.id)).toBe(10_000 - 720);
  });
});

describe("отчёты, режим и права", () => {
  it("итоги смены и дня: расход сырья за вычетом возвратов", async () => {
    const s = await setup();
    const m = await manager(s.outlet.id, "6183");
    const shift = await openShift(m.c, s.outlet.id);
    const sale = await sell(m.c, s, [cap(s, 3)]);
    await m.c.call("POST", `/pos/receipts/${sale.data.receipt.id}/refund`, { clientId: uid(), lines: [{ lineId: sale.data.receipt.lines[0].id, qtyMilli: 1000 }] });
    const rep = await m.c.call("GET", `/pos/shifts/${shift.id}`);
    expect(rep.status).toBe(200);
    const milk = rep.data.consumption.find((c: { itemId: string }) => c.itemId === s.milk.id);
    expect(milk).toMatchObject({ qtyMilli: 360, unit: "л" });
    expect(milk.costKop).toBe(Math.round((360 * 9_000) / 1000));
    const day = await owner.call("GET", `/stock/consumption?outletId=${s.outlet.id}&date=${new Date().toISOString().slice(0, 10)}`);
    expect(day.status).toBe(200);
    expect(day.data.items.find((c: { itemId: string }) => c.itemId === s.beans.id).qtyMilli).toBe(36);
    expect(day.data.totalCostKop).toBe(2 * (2_700 + 1_620 + 800));
    const z = await m.c.call("POST", `/pos/shifts/${shift.id}/close`, { countedCashKop: null });
    expect(z.status).toBe(200);
    expect(z.data.shift.zReport.consumption.length).toBe(3);
    expect(z.data.shift.consumption.length).toBe(3);
  });

  it("режим списания меняется в карточке товара; продавцу менять режим и смотреть склад нельзя", async () => {
    const s = await setup();
    const seller = await terminalSeller(s.outlet.id);
    const upd = await owner.call("PATCH", `/products/${s.bread.id}`, { writeOffMode: "TECH_CARD" });
    expect(upd.status).toBe(200);
    expect(upd.data.writeOffMode).toBe("TECH_CARD");
    expect((await db.product.findUniqueOrThrow({ where: { id: s.bread.id } })).writeOffMode).toBe("TECH_CARD");
    const deny = await seller.c.call("PATCH", `/products/${s.bread.id}`, { writeOffMode: "FINISHED_STOCK" });
    expect(deny.status).toBe(403);
    expect((await seller.c.call("GET", "/stock")).status).toBe(403);
    expect((await seller.c.call("GET", "/stock/consumption")).status).toBe(403);
    const bad = await owner.call("PATCH", `/products/${s.bread.id}`, { writeOffMode: "MAGIC" });
    expect(bad.status).toBe(400);
  });

  it("позиции-заготовки: заготовку можно привязать к техкарте семьи через номенклатуру", async () => {
    const s = await setup();
    const r = await owner.call("PATCH", `/stock-items/${s.water.id}`, { semiRecipeFamilyId: null, minQtyMilli: 100 });
    expect(r.status).toBe(200);
    const fam = await db.recipe.findFirstOrThrow({ where: { name: { startsWith: "Сироп" }, familyId: { contains: s.tag } } });
    const link = await owner.call("PATCH", `/stock-items/${s.syrup.id}`, { semiRecipeFamilyId: fam.familyId });
    expect(link.status).toBe(200);
    expect(link.data.semiRecipeFamilyId).toBe(fam.familyId);
  });
});
