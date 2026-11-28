import { beforeAll, describe, expect, it } from "vitest";
import { ownerClient, terminalSeller, type Client } from "../support/api";
import { db } from "@/server/db";
import { computeBalances } from "@/server/services/ops/stock";
import { randomUUID } from "node:crypto";

let entityId: string;
let owner: Client;
const uid = () => randomUUID();

/** Бар: капучино 250 ₽ по техкарте (зёрна 18 г, молоко 180 мл, стакан) + молоко овсяное, сиропы, группы модификаторов. */
async function setup() {
  const tag = Math.random().toString(36).slice(2, 7);
  const outlet = await db.outlet.create({ data: { legalEntityId: entityId, name: `Бар-${tag}`, city: "Санкт-Петербург", status: "OPEN" } });
  const wh = await db.warehouse.create({ data: { legalEntityId: entityId, outletId: outlet.id, name: `Склад ${tag}` } });
  const cat = await db.productCategory.create({ data: { name: `Кофе ${tag}` } });
  const mk = (name: string, unit: string, cost: number, kind: "RAW" | "PACKAGING" = "RAW", extra: Record<string, unknown> = {}) => db.stockItem.create({ data: { name: `${name} ${tag}`, kind, unit, costKop: BigInt(cost), ...extra } });
  const beans = await mk("Зёрна", "кг", 150_000);
  const milk = await mk("Молоко", "л", 9_000);
  const oat = await mk("Овсяное", "л", 20_000);
  const cup = await mk("Стакан", "шт", 800, "PACKAGING");
  const sugar = await mk("Сахар", "кг", 8_000);
  const water = await mk("Вода", "л", 100);
  const stockIn = (itemId: string, qtyMilli: number) => db.stockMovement.create({ data: { legalEntityId: entityId, warehouseId: wh.id, itemId, type: "RECEIPT", qtyMilli, date: new Date() } });
  for (const [i, q] of [[beans, 2_000], [milk, 10_000], [oat, 10_000], [cup, 100_000], [sugar, 5_000], [water, 10_000]] as const) await stockIn(i.id, q);
  const syrupRecipe = await db.recipe.create({ data: { familyId: `fam-${tag}`, name: `Сироп ${tag}`, status: "ACTIVE", yieldQty: 1, ingredients: { create: [{ itemId: sugar.id, qtyMilli: 600 }, { itemId: water.id, qtyMilli: 500 }] } } });
  const vanilla = await mk("Сироп ванильный", "л", 0, "RAW", { semiRecipeFamilyId: syrupRecipe.familyId });
  const caramel = await mk("Сироп карамельный", "л", 90_000);
  await stockIn(caramel.id, 3_000);
  const cappuccino = await db.product.create({ data: { name: `Капучино ${tag}`, priceKop: BigInt(25_000), categoryId: cat.id, writeOffMode: "TECH_CARD", outletIds: [outlet.id] } });
  await db.recipe.create({
    data: { familyId: `cap-${tag}`, name: `Капучино ${tag}`, productId: cappuccino.id, status: "ACTIVE", yieldQty: 1, ingredients: { create: [{ itemId: beans.id, qtyMilli: 18 }, { itemId: milk.id, qtyMilli: 180 }, { itemId: cup.id, qtyMilli: 1000 }] } },
  });
  const bread = await db.product.create({ data: { name: `Багет ${tag}`, priceKop: BigInt(16_000), categoryId: cat.id, outletIds: [outlet.id] } });
  const breadItem = await db.stockItem.create({ data: { name: `Багет ${tag} (готовая)`, kind: "FINISHED", unit: "шт", productId: bread.id, costKop: BigInt(5_000) } });
  await stockIn(breadItem.id, 20_000);

  // группы создаём через API: проверяем и управление в каталоге
  const gm = await owner.call("POST", "/modifier-groups", {
    name: `Молоко ${tag}`, required: true, minSelect: 1, maxSelect: 1, sortOrder: 10, productIds: [cappuccino.id],
    options: [
      { name: "обычное", priceDeltaKop: 0, isDefault: true, sortOrder: 0 },
      { name: "овсяное", priceDeltaKop: 6000, sortOrder: 10, effect: { replace: [{ fromItemId: milk.id, toItemId: oat.id, factorBp: 10000 }] } },
    ],
  });
  expect(gm.status).toBe(201);
  const gs = await owner.call("POST", "/modifier-groups", {
    name: `Сироп ${tag}`, required: false, minSelect: 0, maxSelect: 2, sortOrder: 20, productIds: [cappuccino.id],
    options: [
      { name: "ванильный", priceDeltaKop: 4000, sortOrder: 0, effect: { add: [{ itemId: vanilla.id, qtyMilli: 15 }] } },
      { name: "карамельный", priceDeltaKop: 4000, sortOrder: 10, effect: { add: [{ itemId: caramel.id, qtyMilli: 15 }] } },
      { name: "лесной орех", priceDeltaKop: 4000, sortOrder: 20 },
    ],
  });
  const gx = await owner.call("POST", "/modifier-groups", {
    name: `Доп ${tag}`, required: false, minSelect: 0, maxSelect: 1, sortOrder: 30, productIds: [cappuccino.id],
    options: [{ name: "доп. шот", priceDeltaKop: 5000, effect: { add: [{ itemId: beans.id, qtyMilli: 18 }] } }],
  });
  const opt = (g: { data: { options: { id: string; name: string }[] } }, name: string) => g.data.options.find((o) => o.name === name)!.id;
  const ids = { cow: opt(gm, "обычное"), oat: opt(gm, "овсяное"), van: opt(gs, "ванильный"), car: opt(gs, "карамельный"), nut: opt(gs, "лесной орех"), shot: opt(gx, "доп. шот") };
  return { tag, outlet, wh, beans, milk, oat, cup, sugar, water, vanilla, caramel, cappuccino, bread, breadItem, gm, gs, gx, ids };
}
type S = Awaited<ReturnType<typeof setup>>;

const bal = async (s: S, itemId: string) => (await computeBalances([entityId], s.wh.id)).find((b) => b.itemId === itemId)?.qtyMilli ?? 0;
async function openShift(c: Client, outletId: string) {
  const r = await c.call("POST", "/pos/shifts", { outletId, openingCashKop: 100_000 });
  expect(r.status).toBe(201);
}
const sell = (c: Client, s: S, lines: unknown[], extra: Record<string, unknown> = {}) => c.call("POST", "/pos/receipts", { clientId: uid(), outletId: s.outlet.id, tenderedKop: 1_000_000, lines, ...extra });
const cap = (s: S, modifierIds: string[], priceKop: number, n = 1) => ({ productId: s.cappuccino.id, qtyMilli: n * 1000, priceKop, modifierIds });

beforeAll(async () => {
  entityId = (await db.legalEntity.findFirstOrThrow()).id;
  owner = await ownerClient();
  await db.integrationState.deleteMany({ where: { key: "atol" } });
});

describe("управление модификаторами в каталоге", () => {
  it("группа с вариантами и привязкой к товару сохраняется, видна в списке и в каталоге кассы только активной", async () => {
    const s = await setup();
    const list = await owner.call("GET", "/modifier-groups");
    const g = list.data.find((x: { id: string }) => x.id === s.gs.data.id);
    expect(g).toMatchObject({ required: false, maxSelect: 2, productIds: [s.cappuccino.id] });
    expect(g.options).toHaveLength(3);
    expect(g.options[0]).toMatchObject({ priceDeltaKop: 4000, effect: { add: [{ itemId: s.vanilla.id, qtyMilli: 15 }] } });
    const cat = await owner.call("GET", `/pos/catalog?outletId=${s.outlet.id}`);
    const p = cat.data.products.find((x: { id: string }) => x.id === s.cappuccino.id);
    expect(p.modifierGroups.map((x: { name: string }) => x.name)).toEqual([`Молоко ${s.tag}`, `Сироп ${s.tag}`, `Доп ${s.tag}`]);
    expect(p.modifierGroups[0]).toMatchObject({ required: true, min: 1, max: 1 });
    expect(p.modifierGroups[0].options.find((o: { name: string }) => o.name === "обычное")).toMatchObject({ isDefault: true, priceDeltaKop: 0 });
    // эффекты состава кассе не отдаются: только название, цена, признак «по умолчанию»
    expect(JSON.stringify(p.modifierGroups)).not.toContain("effect");
    // отключённая группа с кассы пропадает
    await db.modifierGroup.update({ where: { id: s.gx.data.id }, data: { isActive: false } });
    const cat2 = await owner.call("GET", `/pos/catalog?outletId=${s.outlet.id}`);
    expect(cat2.data.products.find((x: { id: string }) => x.id === s.cappuccino.id).modifierGroups).toHaveLength(2);
  });

  it("проверки: минимум больше максимума, несуществующее сырьё, дубли названий, по умолчанию больше максимума", async () => {
    const s = await setup();
    const base = { name: "Тест", required: false, minSelect: 0, maxSelect: 1, productIds: [], options: [{ name: "а", priceDeltaKop: 0 }] };
    expect((await owner.call("POST", "/modifier-groups", { ...base, minSelect: 3, maxSelect: 2 })).status).toBe(400);
    expect((await owner.call("POST", "/modifier-groups", { ...base, options: [{ name: "а", priceDeltaKop: 0, effect: { add: [{ itemId: "нет-такого", qtyMilli: 5 }] } }] })).status).toBe(400);
    expect((await owner.call("POST", "/modifier-groups", { ...base, options: [{ name: "а" }, { name: "А" }] })).status).toBe(400);
    expect((await owner.call("POST", "/modifier-groups", { ...base, options: [{ name: "а", isDefault: true }, { name: "б", isDefault: true }] })).status).toBe(400);
    expect((await owner.call("POST", "/modifier-groups", { ...base, productIds: ["нет"] })).status).toBe(400);
    expect((await owner.call("POST", "/modifier-groups", { ...base, options: [] })).status).toBe(400);
    expect(s.gm.status).toBe(201);
  });

  it("продавец на кассе не может управлять модификаторами, но каталог кассы получает", async () => {
    const s = await setup();
    const seller = await terminalSeller(s.outlet.id);
    const body = { name: "Хак", required: false, minSelect: 0, maxSelect: 1, productIds: [], options: [{ name: "а", priceDeltaKop: 0 }] };
    expect((await seller.c.call("POST", "/modifier-groups", body)).status).toBe(403);
    expect((await seller.c.call("PATCH", `/modifier-groups/${s.gm.data.id}`, body)).status).toBe(403);
    expect((await seller.c.call("DELETE", `/modifier-groups/${s.gm.data.id}`)).status).toBe(403);
    expect((await seller.c.call("GET", `/pos/catalog?outletId=${s.outlet.id}`)).status).toBe(200);
  });
});

describe("цена и чек", () => {
  it("капучино на овсяном молоке с ванильным сиропом: 250 + 60 + 40 = 350 ₽; название с добавками, одна фискальная строка", async () => {
    const s = await setup();
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const r = await sell(seller.c, s, [cap(s, [s.ids.oat, s.ids.van], 35_000)]);
    expect(r.status).toBe(201);
    const rec = r.data.receipt;
    expect(rec.totalKop).toBe(35_000);
    expect(rec.lines).toHaveLength(1);
    expect(rec.lines[0]).toMatchObject({ name: `Капучино ${s.tag} (овсяное, ванильный)`, priceKop: 35_000, amountKop: 35_000 });
    expect(rec.lines[0].modifiers.map((m: { name: string; priceDeltaKop: number }) => [m.name, m.priceDeltaKop])).toEqual([["овсяное", 6000], ["ванильный", 4000]]);
    expect(rec.status).toBe("FISCALIZED");
    expect(rec.fiscalMode).toBe("emulator");
    // выручка по продаже — с надбавками, название товара в продажах без добавок
    const sale = await db.sale.findUniqueOrThrow({ where: { id: rec.saleId }, include: { lines: true } });
    expect(Number(sale.lines[0].amountKop)).toBe(35_000);
    expect(sale.lines[0].name).toBe(`Капучино ${s.tag}`);
  });

  it("«обычное» молоко (по умолчанию, 0 ₽) в названии чека не пишется", async () => {
    const s = await setup();
    await openShift(owner, s.outlet.id);
    const r = await sell(owner, s, [cap(s, [s.ids.cow], 25_000)]);
    expect(r.status).toBe(201);
    expect(r.data.receipt.lines[0].name).toBe(`Капучино ${s.tag}`);
    expect(r.data.receipt.lines[0].modifiers).toHaveLength(1);
  });

  it("неверная цена (без надбавок) — 409; обязательная группа не выбрана — 400; больше максимума — 400; чужой вариант — 400", async () => {
    const s = await setup();
    await openShift(owner, s.outlet.id);
    expect((await sell(owner, s, [cap(s, [s.ids.oat], 25_000)])).status).toBe(409);
    const none = await sell(owner, s, [cap(s, [], 25_000)]);
    expect(none.status).toBe(400);
    expect(none.data.error?.message ?? JSON.stringify(none.data)).toMatch(/Молоко/);
    expect((await sell(owner, s, [cap(s, [s.ids.cow, s.ids.van, s.ids.car, s.ids.nut], 37_000)])).status).toBe(400);
    expect((await sell(owner, s, [cap(s, [s.ids.cow, s.ids.oat], 31_000)])).status).toBe(400);
    const other = await setup();
    expect((await sell(owner, s, [cap(s, [other.ids.cow], 25_000)])).status).toBe(400);
    expect(await db.posReceipt.count({ where: { shiftId: (await db.posShift.findFirstOrThrow({ where: { outletId: s.outlet.id } })).id } })).toBe(0);
  });

  it("товар без модификаторов продаётся как раньше (поле можно не передавать)", async () => {
    const s = await setup();
    await openShift(owner, s.outlet.id);
    const r = await sell(owner, s, [{ productId: s.bread.id, qtyMilli: 1000, priceKop: 16_000 }]);
    expect(r.status).toBe(201);
    expect(r.data.receipt.lines[0].modifiers).toEqual([]);
  });

  it("тот же товар с разными модификаторами — разные строки чека, одинаковые наборы приходят одной строкой кассы", async () => {
    const s = await setup();
    await openShift(owner, s.outlet.id);
    const r = await sell(owner, s, [cap(s, [s.ids.cow], 25_000, 2), cap(s, [s.ids.oat], 31_000), cap(s, [s.ids.oat, s.ids.van], 35_000)]);
    expect(r.status).toBe(201);
    expect(r.data.receipt.lines).toHaveLength(3);
    expect(r.data.receipt.totalKop).toBe(2 * 25_000 + 31_000 + 35_000);
  });
});

describe("списание сырья с модификаторами", () => {
  it("овсяное вместо обычного молока, сироп 15 мл (ваниль → сахар и вода), доп. шот +18 г зёрен", async () => {
    const s = await setup();
    await openShift(owner, s.outlet.id);
    const r = await sell(owner, s, [cap(s, [s.ids.oat, s.ids.van, s.ids.shot], 40_000, 2)]);
    expect(r.status).toBe(201);
    expect(await bal(s, s.milk.id)).toBe(10_000); // обычное молоко не тронуто
    expect(await bal(s, s.oat.id)).toBe(10_000 - 360);
    expect(await bal(s, s.beans.id)).toBe(2_000 - 2 * (18 + 18));
    expect(await bal(s, s.sugar.id)).toBe(5_000 - 18); // 2 × 15 мл × 600 г/л
    expect(await bal(s, s.water.id)).toBe(10_000 - 15);
    expect(await bal(s, s.cup.id)).toBe(100_000 - 2_000);
    const mv = await db.stockMovement.findMany({ where: { posReceiptId: r.data.receipt.id, type: "SALE_CONSUMPTION" } });
    expect(mv.every((m) => m.posReceiptLineId && m.reason?.includes("(овсяное, ванильный, доп. шот)"))).toBe(true);
    // себестоимость учитывает модификаторы (копейки): зёрна 36 г × 150 + овсяное 180 мл × 20 + стакан 800 + сахар 9 г × 8 + вода 7,5 мл × 0,1
    const sale = await db.sale.findUniqueOrThrow({ where: { id: r.data.receipt.saleId }, include: { lines: true } });
    const unit = 36 * 150 + 180 * 20 + 800 + 9 * 8 + 0.75;
    expect(Math.abs(Number(sale.lines[0].costKop) - 2 * unit)).toBeLessThanOrEqual(4);
  });

  it("без модификаторов и с «обычным» молоком — расход точно по техкарте", async () => {
    const s = await setup();
    await openShift(owner, s.outlet.id);
    expect((await sell(owner, s, [cap(s, [s.ids.cow], 25_000)])).status).toBe(201);
    expect(await bal(s, s.milk.id)).toBe(10_000 - 180);
    expect(await bal(s, s.oat.id)).toBe(10_000);
    expect(await bal(s, s.beans.id)).toBe(2_000 - 18);
  });

  it("два сиропа: ваниль и карамель списываются каждый по 15 мл", async () => {
    const s = await setup();
    await openShift(owner, s.outlet.id);
    expect((await sell(owner, s, [cap(s, [s.ids.cow, s.ids.van, s.ids.car], 33_000)])).status).toBe(201);
    expect(await bal(s, s.caramel.id)).toBe(3_000 - 15);
    expect(await bal(s, s.sugar.id)).toBe(5_000 - 9);
  });
});

describe("возврат с модификаторами", () => {
  it("частичный возврат возвращает овсяное и шот в той же доле, полный — всё; строки возврата сохраняют модификаторы", async () => {
    const s = await setup();
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const sale = await sell(seller.c, s, [cap(s, [s.ids.oat, s.ids.shot], 36_000, 2)]);
    expect(sale.status).toBe(201);
    const rec = sale.data.receipt;
    expect(await bal(s, s.oat.id)).toBe(10_000 - 360);
    expect(await bal(s, s.beans.id)).toBe(2_000 - 72);
    // возврат оформляет владелец (подтверждение управляющего не нужно)
    const ret = (qtyMilli: number) => owner.call("POST", `/pos/receipts/${rec.id}/refund`, { clientId: uid(), lines: [{ lineId: rec.lines[0].id, qtyMilli }], reason: "Остыл" });
    const r1 = await ret(1000);
    expect(r1.status).toBe(201);
    expect(r1.data.receipt.lines[0].modifiers.map((m: { name: string }) => m.name)).toEqual(["овсяное", "доп. шот"]);
    expect(r1.data.receipt.lines[0].name).toBe(`Капучино ${s.tag} (овсяное, доп. шот)`);
    expect(await bal(s, s.oat.id)).toBe(10_000 - 180);
    expect(await bal(s, s.beans.id)).toBe(2_000 - 36);
    expect((await ret(1000)).status).toBe(201);
    expect(await bal(s, s.oat.id)).toBe(10_000);
    expect(await bal(s, s.beans.id)).toBe(2_000);
    expect(await bal(s, s.milk.id)).toBe(10_000);
    // отчёт: после полного возврата модификаторов не осталось
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });
    const rep = await owner.call("GET", `/sales/modifiers?from=${today}&to=${today}&outletId=${s.outlet.id}`);
    expect(rep.status).toBe(200);
    expect(rep.data.items).toEqual([]);
  });
});

describe("офлайн-очередь", () => {
  const fiscal = { docNumber: 77, sign: "123456", receiptNumber: 5, shiftNumber: 3, fnNumber: "9999078900001234", regNumber: "0001234567890123", at: "2026-11-20T08:00:00+03:00", fnsUrl: null, emulated: true };

  it("чек с модификаторами из очереди записывается с ценой кассы, один раз; расход как при онлайн-продаже", async () => {
    const s = await setup();
    await openShift(owner, s.outlet.id);
    const clientId = uid();
    const body = { clientId, outletId: s.outlet.id, tenderedKop: 40_000, lines: [cap(s, [s.ids.oat, s.ids.van], 35_000)], offline: true, soldAt: "2026-11-20T08:00:00.000Z" };
    const a = await owner.call("POST", "/pos/receipts", body);
    expect(a.status).toBe(201);
    expect(a.data.receipt.offline).toBe(true);
    expect(a.data.receipt.lines[0].modifiers).toHaveLength(2);
    const b = await owner.call("POST", "/pos/receipts", body);
    expect(b.data.duplicate).toBe(true);
    expect(await bal(s, s.oat.id)).toBe(10_000 - 180);
    expect(await bal(s, s.sugar.id)).toBe(5_000 - 9);
    expect(await db.posReceiptLineModifier.count({ where: { line: { receiptId: a.data.receipt.id } } })).toBe(2);
  });

  it("чек, уже пробитый на ККТ в офлайне, принимается, даже если после продажи вариант отключили или цены изменили", async () => {
    const s = await setup();
    await openShift(owner, s.outlet.id);
    await db.modifierOption.update({ where: { id: s.ids.oat }, data: { isActive: false } });
    await db.modifierOption.update({ where: { id: s.ids.van }, data: { priceDeltaKop: 5_000 } });
    const r = await sell(owner, s, [cap(s, [s.ids.oat, s.ids.van], 35_000)], { offline: true, soldAt: "2026-11-20T08:00:00.000Z", fiscal, fiscalTaskId: uid() });
    expect(r.status).toBe(201);
    expect(r.data.receipt.totalKop).toBe(35_000);
    expect(r.data.receipt.lines[0].priceKop).toBe(35_000);
    expect(r.data.receipt.fiscalDocNumber).toBe(77);
    // без фискального результата тот же чек отклоняется: вариант отключён, цена не сходится
    expect((await sell(owner, s, [cap(s, [s.ids.oat, s.ids.van], 35_000)])).status).toBe(400);
  });
});

describe("отчёт по модификаторам", () => {
  it("сколько раз выбрано и выручка от надбавок, с учётом количества и частичного возврата", async () => {
    const s = await setup();
    await openShift(owner, s.outlet.id);
    const sale = await sell(owner, s, [cap(s, [s.ids.oat, s.ids.van], 35_000, 3), cap(s, [s.ids.cow], 25_000)]);
    expect(sale.status).toBe(201);
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });
    const get = async () => (await owner.call("GET", `/sales/modifiers?from=${today}&to=${today}&outletId=${s.outlet.id}`)).data;
    const rep = await get();
    const row = (name: string) => rep.items.find((x: { name: string }) => x.name === name);
    expect(row("овсяное")).toMatchObject({ qty: 3, revenueKop: 18_000 });
    expect(row("ванильный")).toMatchObject({ qty: 3, revenueKop: 12_000 });
    expect(row("обычное")).toMatchObject({ qty: 1, revenueKop: 0 });
    expect(rep.revenueKop).toBe(30_000);
    const ref = await owner.call("POST", `/pos/receipts/${sale.data.receipt.id}/refund`, { clientId: uid(), lines: [{ lineId: sale.data.receipt.lines[0].id, qtyMilli: 1000 }], reason: "Ошибка" });
    expect(ref.status).toBe(201);
    const rep2 = await get();
    expect(rep2.items.find((x: { name: string }) => x.name === "овсяное")).toMatchObject({ qty: 2, revenueKop: 12_000 });
    expect(rep2.revenueKop).toBe(20_000);
  });

  it("аннулированный чек в отчёт не попадает", async () => {
    const s = await setup();
    await openShift(owner, s.outlet.id);
    const sale = await sell(owner, s, [cap(s, [s.ids.oat], 31_000)]);
    await db.posReceipt.update({ where: { id: sale.data.receipt.id }, data: { status: "CANCELLED" } });
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });
    const rep = await owner.call("GET", `/sales/modifiers?from=${today}&to=${today}&outletId=${s.outlet.id}`);
    expect(rep.data.items).toEqual([]);
  });
});

describe("изменение и удаление групп", () => {
  it("вариант из чеков при удалении из группы отключается, а не удаляется; группу с историей удалить нельзя; пустую — можно", async () => {
    const s = await setup();
    await openShift(owner, s.outlet.id);
    expect((await sell(owner, s, [cap(s, [s.ids.oat], 31_000)])).status).toBe(201);
    const cur = (await owner.call("GET", "/modifier-groups")).data.find((x: { id: string }) => x.id === s.gm.data.id);
    const save = await owner.call("PATCH", `/modifier-groups/${s.gm.data.id}`, {
      name: cur.name, required: true, minSelect: 1, maxSelect: 1, productIds: [s.cappuccino.id],
      options: cur.options.filter((o: { name: string }) => o.name === "обычное").map((o: { id: string; name: string; priceDeltaKop: number; isDefault: boolean }) => ({ id: o.id, name: o.name, priceDeltaKop: o.priceDeltaKop, isDefault: o.isDefault })),
    });
    expect(save.status).toBe(200);
    expect(save.data.options.find((o: { id: string }) => o.id === s.ids.oat)).toMatchObject({ isActive: false });
    expect((await owner.call("DELETE", `/modifier-groups/${s.gm.data.id}`)).status).toBe(409);
    expect((await owner.call("DELETE", `/modifier-groups/${s.gx.data.id}`)).status).toBe(200);
    expect(await db.modifierGroup.count({ where: { id: s.gx.data.id } })).toBe(0);
  });
});
