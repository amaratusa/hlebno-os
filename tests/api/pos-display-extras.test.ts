import { beforeAll, describe, expect, it } from "vitest";
import { client, ownerClient, terminalSeller, userClient, type Client } from "../support/api";
import { db } from "@/server/db";
import { randomUUID } from "node:crypto";

let entityId: string;
let owner: Client;

async function setup() {
  const tag = Math.random().toString(36).slice(2, 7);
  const outlet = await db.outlet.create({ data: { legalEntityId: entityId, name: `Экран2-${tag}`, city: "Санкт-Петербург", status: "OPEN" } });
  const cat = await db.productCategory.create({ data: { name: `Выпечка ${tag}` } });
  const hit = await db.product.create({ data: { name: `Хит ${tag}`, priceKop: BigInt(19000), categoryId: cat.id, outletIds: [outlet.id], createdAt: new Date(Date.now() - 200 * 86_400_000) } });
  const fresh = await db.product.create({ data: { name: `Новинка ${tag}`, priceKop: BigInt(25000), categoryId: cat.id, outletIds: [outlet.id] } });
  const other = await db.product.create({ data: { name: `Чужая ${tag}`, priceKop: BigInt(10000), outletIds: ["другая-точка"] } });
  // Реальные продажи точки: хит продан трижды
  for (let i = 0; i < 3; i++) {
    const sale = await db.sale.create({ data: { legalEntityId: entityId, outletId: outlet.id, soldAt: new Date(), totalKop: BigInt(19000), paymentMethod: "CASH" } });
    await db.saleLine.create({ data: { saleId: sale.id, productId: hit.id, name: hit.name, qtyMilli: 1000, amountKop: BigInt(19000) } });
  }
  return { outlet, hit, fresh, other, key: randomUUID() };
}

async function sellOn(c: Client, outletId: string, productId: string, openShift = true) {
  if (openShift) {
    const sh = await c.call("POST", "/pos/shifts", { outletId, openingCashKop: 100_000 });
    expect(sh.status).toBe(201);
  }
  const r = await c.call("POST", "/pos/receipts", { clientId: randomUUID(), outletId, tenderedKop: 50_000, lines: [{ productId, qtyMilli: 1000, priceKop: 19000 }] });
  expect(r.status).toBe(201);
  return r.data.receipt as { id: string };
}

beforeAll(async () => {
  entityId = (await db.legalEntity.findFirstOrThrow()).id;
  owner = await ownerClient();
});

describe("экран покупателя: слайды, QR, настройки", () => {
  it("слайды: хиты из продаж точки, новинка по дате, чужой товар не попадает, QR — демо-заглушки по умолчанию", async () => {
    const s = await setup();
    const session = await owner.call("POST", "/pos/display/session", { outletId: s.outlet.id, terminalKey: s.key });
    const token = session.data.token as string;
    const anon = client();
    const r = await anon.call("GET", `/pos/display/content?token=${token}`);
    expect(r.status).toBe(200);
    const names = r.data.slides.filter((x: { slide: string }) => x.slide === "product").map((x: { name: string; tag: string }) => `${x.tag}:${x.name}`);
    expect(names).toContain(`hit:${s.hit.name}`);
    expect(names).toContain(`new:${s.fresh.name}`);
    expect(names.join()).not.toContain("Чужая");
    const qr = r.data.slides.filter((x: { slide: string }) => x.slide === "qr");
    expect(qr.length).toBeGreaterThan(0);
    expect(qr.every((x: { placeholder: boolean }) => x.placeholder)).toBe(true);
    expect(r.data.corner.placeholder).toBe(true);
    // по ключу терминала тоже (браузер кассы без ссылки)
    expect((await anon.call("GET", `/pos/display/content?terminalKey=${s.key}`)).status).toBe(200);
    expect((await anon.call("GET", `/pos/display/content?token=несуществующий-токен-12345`)).status).toBe(400);
    expect((await anon.call("GET", `/pos/display/content`)).status).toBe(400);
  });

  it("настройки: менеджер сохраняет ссылки и выключает слайды; продавцу нельзя; плохая ссылка отклоняется", async () => {
    const s = await setup();
    const seller = await terminalSeller(s.outlet.id);
    expect((await seller.c.call("GET", `/pos/display/settings?outletId=${s.outlet.id}`)).status).toBe(403);
    const got = await owner.call("GET", `/pos/display/settings?outletId=${s.outlet.id}`);
    expect(got.status).toBe(200);
    expect(got.data.saved).toBe(false);
    const settings = { ...got.data.settings, slideSeconds: 10, qrLinks: [{ id: "a1", kind: "preorder", label: "Торты на заказ", caption: "", url: "https://tort.example.org/order", corner: true }] };
    const bad = await owner.call("PATCH", "/pos/display/settings", { outletId: s.outlet.id, settings: { ...settings, qrLinks: [{ ...settings.qrLinks[0], url: "javascript:alert(1)" }] } });
    expect(bad.status).toBe(400);
    const ok = await owner.call("PATCH", "/pos/display/settings", { outletId: s.outlet.id, settings });
    expect(ok.status).toBe(200);
    expect(ok.data.settings.slideSeconds).toBe(10);
    const session = await owner.call("POST", "/pos/display/session", { outletId: s.outlet.id, terminalKey: s.key });
    const c = await client().call("GET", `/pos/display/content?token=${session.data.token}`);
    const q = c.data.slides.filter((x: { slide: string }) => x.slide === "qr");
    expect(q).toHaveLength(1);
    expect(q[0]).toMatchObject({ label: "Торты на заказ", placeholder: false, url: "https://tort.example.org/order" });
    expect(c.data.settings.slideSeconds).toBe(10);
    const off = await owner.call("PATCH", "/pos/display/settings", { outletId: s.outlet.id, settings: { ...settings, slideshowEnabled: false } });
    expect(off.status).toBe(200);
  });
});

describe("экран покупателя: оценка покупки", () => {
  it("оценка сохраняется на чек и кассира, второй раз не перезаписывает, чужая точка и выход за шкалу отклоняются", async () => {
    const s = await setup();
    const seller = await terminalSeller(s.outlet.id);
    const receipt = await sellOn(seller.c, s.outlet.id, s.hit.id);
    const session = await seller.c.call("POST", "/pos/display/session", { outletId: s.outlet.id, terminalKey: s.key });
    const token = session.data.token as string;
    const anon = client();

    expect((await anon.call("POST", "/pos/display/rate", { token, receiptId: receipt.id, score: 6 })).status).toBe(400);
    const ok = await anon.call("POST", "/pos/display/rate", { token, receiptId: receipt.id, score: 4 });
    expect(ok.status).toBe(200);
    expect(ok.data).toMatchObject({ ok: true, already: false });
    const again = await anon.call("POST", "/pos/display/rate", { token, receiptId: receipt.id, score: 1 });
    expect(again.data).toMatchObject({ ok: true, already: true });
    const row = await db.posRating.findUniqueOrThrow({ where: { receiptId: receipt.id } });
    expect(row).toMatchObject({ score: 4, scale: 5, outletId: s.outlet.id, cashierId: seller.user.id });
    expect(row.saleId).toBeTruthy();

    // экран другой точки не может оценить этот чек
    const other = await setup();
    const sess2 = await owner.call("POST", "/pos/display/session", { outletId: other.outlet.id, terminalKey: other.key });
    const foreign = await anon.call("POST", "/pos/display/rate", { token: sess2.data.token, receiptId: receipt.id, score: 5 });
    expect(foreign.status).toBe(404);
    expect((await anon.call("POST", "/pos/display/rate", { receiptId: receipt.id, score: 5 })).status).toBe(400);
  });

  it("отключённая оценка и старый чек не принимаются", async () => {
    const s = await setup();
    const receipt = await sellOn(owner, s.outlet.id, s.hit.id);
    const session = await owner.call("POST", "/pos/display/session", { outletId: s.outlet.id, terminalKey: s.key });
    const token = session.data.token as string;
    const settings = (await owner.call("GET", `/pos/display/settings?outletId=${s.outlet.id}`)).data.settings;
    await owner.call("PATCH", "/pos/display/settings", { outletId: s.outlet.id, settings: { ...settings, ratingEnabled: false } });
    expect((await client().call("POST", "/pos/display/rate", { token, receiptId: receipt.id, score: 5 })).status).toBe(403);
    await owner.call("PATCH", "/pos/display/settings", { outletId: s.outlet.id, settings: { ...settings, ratingEnabled: true, ratingScale: 3 } });
    expect((await client().call("POST", "/pos/display/rate", { token, receiptId: receipt.id, score: 4 })).status).toBe(400);
    await db.posReceipt.update({ where: { id: receipt.id }, data: { soldAt: new Date(Date.now() - 3600_000) } });
    expect((await client().call("POST", "/pos/display/rate", { token, receiptId: receipt.id, score: 3 })).status).toBe(400);
  });

  it("отчёт: руководитель видит точку, кассиров и дни; продавец — только свои оценки, без чужих", async () => {
    const s = await setup();
    const a = await terminalSeller(s.outlet.id);
    const ra = await sellOn(a.c, s.outlet.id, s.hit.id);
    const b = await terminalSeller(s.outlet.id);
    const rb = await sellOn(b.c, s.outlet.id, s.hit.id, false);
    const session = await owner.call("POST", "/pos/display/session", { outletId: s.outlet.id, terminalKey: s.key });
    const token = session.data.token as string;
    await client().call("POST", "/pos/display/rate", { token, receiptId: ra.id, score: 5 });
    await client().call("POST", "/pos/display/rate", { token, receiptId: rb.id, score: 3 });

    const wide = await owner.call("GET", `/pos/ratings?outletId=${s.outlet.id}`);
    expect(wide.status).toBe(200);
    expect(wide.data.scope).toBe("outlet");
    expect(wide.data.total).toMatchObject({ count: 2, avg: 4 });
    expect(wide.data.byCashier.map((x: { userId: string }) => x.userId).sort()).toEqual([a.user.id, b.user.id].sort());
    expect(wide.data.byDay).toHaveLength(1);

    const mine = await a.c.call("GET", `/pos/ratings?outletId=${s.outlet.id}`);
    expect(mine.status).toBe(200);
    expect(mine.data.scope).toBe("personal");
    expect(mine.data.total).toMatchObject({ count: 1, avg: 5 });
    expect(mine.data.byCashier).toHaveLength(1);
    expect(mine.data.byCashier[0].userId).toBe(a.user.id);

    const asMine = await owner.call("GET", `/pos/ratings?outletId=${s.outlet.id}&mine=1`);
    expect(asMine.data.scope).toBe("personal");

    const baker = await userClient("BAKER", { entities: [entityId] });
    const bk = await baker.c.call("GET", "/pos/ratings");
    expect(bk.data).toMatchObject({ scope: "personal", total: { count: 0 } });
  });
});
