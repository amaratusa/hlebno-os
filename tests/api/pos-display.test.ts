import { beforeAll, describe, expect, it } from "vitest";
import { ownerClient, userClient, type Client, client } from "../support/api";
import { db } from "@/server/db";
import { randomUUID } from "node:crypto";

let entityId: string;
let owner: Client;

async function setup() {
  const tag = Math.random().toString(36).slice(2, 7);
  const outlet = await db.outlet.create({ data: { legalEntityId: entityId, name: `Экран-${tag}`, city: "Санкт-Петербург", status: "OPEN" } });
  return { outlet, key: randomUUID() };
}

beforeAll(async () => {
  entityId = (await db.legalEntity.findFirstOrThrow()).id;
  owner = await ownerClient();
});

describe("экран покупателя: серверная синхронизация", () => {
  it("экран получает только фото, отдельно опубликованное для покупателей", async () => {
    const { outlet, key } = await setup();
    const cashierDisplay = await owner.call("POST", "/pos/display/session", { outletId: outlet.id, terminalKey: key });
    expect(cashierDisplay.status).toBe(200);
    const product = await db.product.create({ data: { name: "Товар для проверки фото", priceKop: BigInt(1000), isActive: true, outletIds: [outlet.id] } });
    const pixels = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9o894AAAAASUVORK5CYII=", "base64"));
    const upload = (entityType: string, file: File) => {
      const form = new FormData();
      form.set("entityId", product.id);
      form.set("entityType", entityType);
      form.set("file", file);
      return owner.call("POST", "/attachments", form);
    };
    const internal = await upload("product", new File([pixels], "internal.png", { type: "image/png" }));
    expect(internal.status).toBe(201);
    expect(internal.data.entityType).toBe("product");
    const privateFile = await owner.call("GET", `/attachments/${internal.data.id}`);
    expect(privateFile.status).toBe(200);
    expect(privateFile.res.headers.get("cache-control")).toBe("private, no-store");
    expect((await client().call("GET", `/attachments/${internal.data.id}`)).status).toBe(401);
    const display = (id: string) => client().call("GET", `/pos/display/photo?token=${cashierDisplay.data.token}&id=${id}`);
    expect((await display(internal.data.id)).status).toBe(404);
    const bad = await upload("public-product-cover", new File(["not an image"], "fake.png", { type: "image/png" }));
    expect(bad.status).toBe(400);
    const photo = await upload("public-product-cover", new File([pixels], "published.png", { type: "image/png" }));
    expect(photo.status).toBe(201);
    const visible = await display(photo.data.id);
    expect(visible.status).toBe(200);
    expect(visible.res.headers.get("content-type")).toContain("image/png");
    expect(visible.res.headers.get("cache-control")).toBe("private, no-store");
  });

  it("касса публикует чек, другой клиент без BroadcastChannel видит его сразу; ссылка работает без входа", async () => {
    const { outlet, key } = await setup();
    const seller = await userClient("OUTLET_MANAGER", { entities: [entityId], outletId: outlet.id });
    const session = await seller.c.call("POST", "/pos/display/session", { outletId: outlet.id, terminalKey: key });
    expect(session.status).toBe(200);
    expect(session.data.code).toMatch(/^[A-Z2-9]{6}$/);
    expect(session.data.url).toMatch(/^\/pos\/d\/[\w-]{8,64}$/);
    const token = session.data.token as string;

    const state = {
      type: "cart" as const,
      lines: [{ name: "Круассан классический", qty: "2 шт", amountKop: 36000 }],
      subtotalKop: 36000, discountKop: 0, totalKop: 36000,
    };
    const pushed = await seller.c.call("POST", "/pos/display", { outletId: outlet.id, terminalKey: key, state });
    expect(pushed.status).toBe(200);
    expect(pushed.data.state).toMatchObject({ type: "cart", totalKop: 36000 });

    const logged = await seller.c.call("GET", `/pos/display?outletId=${outlet.id}&terminalKey=${key}`);
    expect(logged.status).toBe(200);
    expect(logged.data.state.lines[0].name).toContain("Круассан");

    const anon = client();
    const view = await anon.call("GET", `/pos/display/view?token=${token}`);
    expect(view.status).toBe(200);
    expect(view.data.state).toMatchObject({ type: "cart", totalKop: 36000 });
    expect(view.data.token).toBeUndefined();

    const redeem = await anon.call("GET", `/pos/display/code?code=${session.data.code}`);
    expect(redeem.status).toBe(200);
    expect(redeem.data.token).toBe(token);

    const paid = { type: "paid" as const, totalKop: 36000, changeKop: 4000, qr: "t=20261127T1500&s=360.00&fn=1&i=1&fp=1&n=1", emulated: true };
    await seller.c.call("POST", "/pos/display", { outletId: outlet.id, terminalKey: key, state: paid });
    const after = await anon.call("GET", `/pos/display/view?token=${token}`);
    expect(after.data.state).toMatchObject({ type: "paid", changeKop: 4000 });
  });

  it("чужая точка и роли без кассы не видят экран; просроченная и старая ссылка не работают", async () => {
    const { outlet, key } = await setup();
    const session = await owner.call("POST", "/pos/display/session", { outletId: outlet.id, terminalKey: key });
    const token = session.data.token as string;
    await owner.call("POST", "/pos/display", { outletId: outlet.id, terminalKey: key, state: { type: "idle", outlet: outlet.name } });

    const baker = await userClient("BAKER", { entities: [entityId] });
    expect((await baker.c.call("GET", `/pos/display?outletId=${outlet.id}`)).status).toBe(403);
    expect((await baker.c.call("POST", "/pos/display", { outletId: outlet.id, terminalKey: key, state: { type: "idle", outlet: null } })).status).toBe(403);

    const other = await userClient("SELLER", { entities: [] });
    expect((await other.c.call("GET", `/pos/display?outletId=${outlet.id}`)).status).toBe(403);

    expect((await client().call("GET", "/pos/display/view?token=does-not-exist-token12")).status).toBe(404);

    const rotated = await owner.call("POST", "/pos/display/session", { outletId: outlet.id, terminalKey: key, rotate: true });
    expect(rotated.data.token).not.toBe(token);
    expect((await client().call("GET", `/pos/display/view?token=${token}`)).status).toBe(404);
    expect((await client().call("GET", `/pos/display/view?token=${rotated.data.token}`)).status).toBe(200);

    await db.posDisplay.update({ where: { terminalKey: key }, data: { pairExpiresAt: new Date(Date.now() - 1000) } });
    expect((await client().call("GET", `/pos/display/view?token=${rotated.data.token}`)).status).toBe(404);
  });

  it("опаздывающий запрос не затирает более новое состояние; вошедший видит экран без ключа терминала", async () => {
    const { outlet, key } = await setup();
    const seller = await userClient("OUTLET_MANAGER", { entities: [entityId], outletId: outlet.id });
    await seller.c.call("POST", "/pos/display/session", { outletId: outlet.id, terminalKey: key });
    const cart = { type: "cart" as const, lines: [{ name: "Багет", qty: "1 шт", amountKop: 16000 }], subtotalKop: 16000, discountKop: 0, totalKop: 16000 };
    const paid = { type: "paid" as const, totalKop: 16000, changeKop: 0, qr: null, emulated: true };
    expect((await seller.c.call("POST", "/pos/display", { outletId: outlet.id, terminalKey: key, state: cart, at: 2_000 })).status).toBe(200);
    expect((await seller.c.call("POST", "/pos/display", { outletId: outlet.id, terminalKey: key, state: paid, at: 3_000 })).data.state.type).toBe("paid");
    const late = await seller.c.call("POST", "/pos/display", { outletId: outlet.id, terminalKey: key, state: { type: "paying", lines: cart.lines, totalKop: 16000 }, at: 1_000 });
    expect(late.status).toBe(200);
    expect(late.data.state.type).toBe("paid");
    const otherKey = "11111111-1111-1111-1111-111111111111";
    const seen = await seller.c.call("GET", `/pos/display?outletId=${outlet.id}&terminalKey=${otherKey}`);
    expect(seen.status).toBe(200);
    expect(seen.data.state.type).toBe("paid");
    const any = await seller.c.call("GET", "/pos/display");
    expect(any.status).toBe(200);
    expect(["cart", "paying", "paid", "idle"]).toContain(any.data.state.type);
  });
});

describe("QA11-BUG-4: открытие кассы не даёт 409 на /pos/display/session", () => {
  it("одновременные «сессия» и «публикация» для нового терминала проходят и дают одну сессию; чужая точка по-прежнему закрыта", async () => {
    const { outlet, key } = await setup();
    const msg = { type: "idle", outlet: outlet.name };
    const [a, b, push] = await Promise.all([
      owner.call("POST", "/pos/display/session", { outletId: outlet.id, terminalKey: key }),
      owner.call("POST", "/pos/display/session", { outletId: outlet.id, terminalKey: key }),
      owner.call("POST", "/pos/display", { outletId: outlet.id, terminalKey: key, state: msg, at: Date.now() }),
    ]);
    expect([a.status, b.status, push.status]).toEqual([200, 200, 200]);
    expect(a.data.code).toBeTruthy();
    expect(b.data.code).toBe(a.data.code);
    expect(await db.posDisplay.count({ where: { terminalKey: key } })).toBe(1);

    const otherEntity = await db.legalEntity.create({ data: { name: `Чужое юрлицо ${randomUUID().slice(0, 6)}` } });
    const foreign = await db.outlet.create({ data: { legalEntityId: otherEntity.id, name: "Чужая точка", city: "Москва", status: "OPEN" } });
    const { c: seller } = await userClient("OUTLET_MANAGER", { entities: [entityId], outletId: outlet.id });
    expect((await seller.call("POST", "/pos/display/session", { outletId: foreign.id, terminalKey: key })).status).toBe(403);
  });
});
