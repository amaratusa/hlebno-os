import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { client, ownerClient, userClient, type Client } from "../support/api";
import { db } from "@/server/db";

const RUN = Date.now().toString(36);
let owner: Client;
let entityId: string;
let outletId: string;

beforeAll(async () => {
  owner = await ownerClient();
  const entity = await db.legalEntity.findFirstOrThrow({ orderBy: { createdAt: "asc" } });
  entityId = entity.id;
  const outlet = await db.outlet.findFirstOrThrow({ where: { legalEntityId: entityId } });
  outletId = outlet.id;
  await db.outlet.update({ where: { id: outletId }, data: { lat: 59.94, lng: 30.31 } });
});

afterEach(() => vi.unstubAllEnvs());

describe("доставка: кухня, кабинет, эмулятор, трекинг", () => {
  it("создаёт заказ с токеном гостя и значком своей доставки", async () => {
    const o = await owner.call("POST", "/orders", {
      legalEntityId: entityId, outletId, isDelivery: true, address: "Невский проспект, 1",
      addressLat: 59.936, addressLng: 30.314, source: "PHONE",
      lines: [{ name: `Хлеб ${RUN}`, qtyMilli: 1000, priceKop: 15000 }],
    });
    expect(o.status).toBe(201);
    expect(o.data.trackingToken).toMatch(/^[0-9a-f]{36}$/);
    expect(o.data.delivery.carrier).toBe("OWN");
    const track = await client().call("GET", `/public/track/${o.data.trackingToken}`);
    expect(track.status).toBe(200);
    expect(track.data.number).toBe(o.data.number);
    expect(track.data.aggregator).toBe(false);
  });

  it("ссылка скрывает устаревшие координаты и данные после доставки, затем истекает", async () => {
    const o = await owner.call("POST", "/orders", {
      legalEntityId: entityId, outletId, isDelivery: true, address: "Тестовый адрес", addressLat: 59.936, addressLng: 30.314,
      lines: [{ name: "Тестовая позиция", qtyMilli: 1000, priceKop: 15000 }],
    });
    expect(o.status).toBe(201);
    const url = `/public/track/${o.data.trackingToken}`;
    await db.delivery.update({ where: { id: o.data.delivery.id }, data: { lastLat: 59.94, lastLng: 30.31, lastLocatedAt: new Date(Date.now() - 10 * 60_000) } });
    const stale = await client().call("GET", url);
    expect(stale.data.courier).toMatchObject({ stale: true, lat: null, lng: null });
    expect(stale.data.courier).not.toHaveProperty("lastLat");
    expect(stale.res.headers.get("cache-control")).toBe("no-store");
    await db.order.update({ where: { id: o.data.id }, data: { status: "DONE" } });
    await db.delivery.update({ where: { id: o.data.delivery.id }, data: { status: "DELIVERED", deliveredAt: new Date() } });
    const finished = await client().call("GET", url);
    expect(finished.status).toBe(200);
    expect(finished.data).toMatchObject({ status: "DONE", address: null, addressLat: null, addressLng: null, lines: [], totalKop: null, courier: null });
    await db.delivery.update({ where: { id: o.data.delivery.id }, data: { deliveredAt: new Date(Date.now() - 25 * 60 * 60_000) } });
    expect((await client().call("GET", url)).status).toBe(404);
    expect((await client().call("POST", `${url}/rating`, { score: 5 })).status).toBe(404);
  });

  it("круговая зона подставляется по координатам", async () => {
    const z = await owner.call("POST", "/delivery-zones", {
      name: `Круг ${RUN}`, priceKop: 25000, minOrderKop: 0, outletId,
      circleLat: 59.94, circleLng: 30.31, radiusMeters: 2000, isActive: true,
    });
    expect(z.status).toBe(201);
    expect(z.data.geometry.type).toBe("Circle");
    const o = await owner.call("POST", "/orders", {
      legalEntityId: entityId, outletId, isDelivery: true, address: "Рядом с точкой",
      addressLat: 59.941, addressLng: 30.311,
      lines: [{ name: "Пирог", qtyMilli: 1000, priceKop: 40000 }],
    });
    expect(o.status).toBe(201);
    expect(o.data.zoneId).toBe(z.data.id);
    expect(o.data.deliveryFeeKop).toBe(25000);
  });

  it("курьер открывает смену, берёт готовый заказ, отмечает путь и доставку, чаевые подтверждает руководитель", async () => {
    const pay = await owner.call("PATCH", `/delivery/pay-settings/${outletId}`, {
      shiftEnabled: true, shiftKop: 40000, perOrderEnabled: true, perOrderKop: 15000,
      perKmEnabled: true, perKmKop: 2000, tipsEnabled: true, bonusesEnabled: true,
    });
    expect(pay.status).toBe(200);
    const o = await owner.call("POST", "/orders", {
      legalEntityId: entityId, outletId, isDelivery: true, address: "Садовая, 10",
      addressLat: 59.93, addressLng: 30.32, cashToCollectKop: 15000,
      lines: [{ name: `Заказ курьера ${RUN}`, qtyMilli: 1000, priceKop: 20000 }],
    });
    expect(o.status).toBe(201);
    expect((await owner.call("POST", `/orders/${o.data.id}/status`, { status: "CONFIRMED" })).status).toBe(200);
    expect((await owner.call("POST", `/orders/${o.data.id}/status`, { status: "IN_PRODUCTION" })).status).toBe(200);
    expect((await owner.call("POST", `/orders/${o.data.id}/status`, { status: "READY" })).status).toBe(200);
    const { c: courier, user } = await userClient("COURIER", { entities: [entityId] });
    expect((await courier.call("POST", `/deliveries/${o.data.delivery.id}/claim`)).status).toBe(409); // нет смены
    expect((await courier.call("POST", "/courier/shift/open", { outletId })).status).toBe(201);
    const taken = await courier.call("POST", `/deliveries/${o.data.delivery.id}/claim`);
    expect(taken.status).toBe(200);
    expect(taken.data.courierId).toBe(user.id);
    const again = await courier.call("POST", `/deliveries/${o.data.delivery.id}/claim`);
    expect(again.status).toBe(409);
    expect((await courier.call("PATCH", `/deliveries/${o.data.delivery.id}`, { status: "PICKED_UP" })).status).toBe(200);
    expect((await courier.call("POST", "/courier/location", { deliveryId: o.data.delivery.id, lat: 59.935, lng: 30.315 })).status).toBe(200);
    expect((await courier.call("PATCH", `/deliveries/${o.data.delivery.id}`, { status: "IN_TRANSIT", distanceMeters: 900_000 })).status).toBe(200);
    const trusted = (await db.delivery.findUniqueOrThrow({ where: { id: o.data.delivery.id } })).distanceMeters;
    expect(trusted).toBeGreaterThan(0);
    expect(trusted).toBeLessThan(5_000);
    expect((await courier.call("POST", `/deliveries/${o.data.delivery.id}/cash`, { collectedKop: 15000 })).status).toBe(200);
    expect((await courier.call("POST", `/deliveries/${o.data.delivery.id}/tip`, { tipKop: 5000, confirmed: true })).status).toBe(403);
    const photo = new FormData();
    photo.set("file", new File([Uint8Array.from([0xff, 0xd8, 0xff, 0xd9])], "door.jpg", { type: "image/jpeg" }));
    const savedPhoto = await courier.call("POST", `/deliveries/${o.data.delivery.id}/photos`, photo);
    expect(savedPhoto.status).toBe(201);
    const photoReply = await courier.call("GET", `/delivery-photos/${savedPhoto.data.id}`);
    expect(photoReply.status).toBe(200);
    expect(photoReply.res.headers.get("cache-control")).toBe("private, no-store");
    expect((await courier.call("PATCH", `/deliveries/${o.data.delivery.id}`, { status: "DELIVERED" })).status).toBe(200);
    const done = await owner.call("GET", `/orders/${o.data.id}`);
    expect(done.data.status).toBe("DONE");
    expect(await db.earningEntry.count({ where: { userId: user.id, sourceId: o.data.delivery.id, kind: "TIP" } })).toBe(0);
    expect((await owner.call("POST", `/deliveries/${o.data.delivery.id}/tip`, { tipKop: 5000, confirmed: true })).status).toBe(200);
    expect((await owner.call("POST", `/deliveries/${o.data.delivery.id}/tip`, { tipKop: 5000, confirmed: true })).status).toBe(409);
    const entries = await db.earningEntry.findMany({ where: { userId: user.id, sourceId: o.data.delivery.id } });
    const kinds = entries.map((e) => e.kind).sort();
    expect(kinds).toContain("DELIVERY_ORDER");
    expect(kinds).toContain("TIP");
    expect(entries.find((e) => e.kind === "TIP")?.amountKop).toBe(BigInt(5000));
    expect(entries.find((e) => e.kind === "DELIVERY_ORDER")?.amountKop).toBe(BigInt(15000));
    const guestTip = await client().call("POST", `/public/track/${done.data.trackingToken}/tip`, { tipKop: 7000 });
    expect(guestTip.status).toBe(409);
    expect((await db.earningEntry.findUniqueOrThrow({ where: { key: `delivery-tip:${o.data.delivery.id}` } })).amountKop).toBe(BigInt(5000));
    const shiftClose = await courier.call("POST", "/courier/shift/close");
    expect(shiftClose.status).toBe(200);
    const shiftPay = await db.earningEntry.findFirst({ where: { userId: user.id, kind: "DELIVERY_SHIFT" } });
    expect(shiftPay?.amountKop).toBe(BigInt(40000));
  });

  it("контакты открываются после назначения, управляющий ограничен своей точкой", async () => {
    const other = await db.outlet.create({ data: { legalEntityId: entityId, name: `Проверка точки ${RUN}`, city: "СПб", status: "OPEN" } });
    const newReady = async (point: string, address: string) => {
      const o = await owner.call("POST", "/orders", { legalEntityId: entityId, outletId: point, isDelivery: true, address, lines: [{ name: "Демо", qtyMilli: 1000, priceKop: 1000 }] });
      expect(o.status).toBe(201);
      for (const status of ["CONFIRMED", "IN_PRODUCTION", "READY"]) expect((await owner.call("POST", `/orders/${o.data.id}/status`, { status })).status).toBe(200);
      return o.data;
    };
    const own = await newReady(outletId, "Тестовый адрес A");
    const foreign = await newReady(other.id, "Тестовый адрес Б");
    const { c: courier } = await userClient("COURIER", { entities: [entityId] });
    expect((await courier.call("GET", "/courier/available")).data).toEqual([]);
    expect((await courier.call("POST", "/courier/shift/open", { outletId })).status).toBe(201);
    const all = await courier.call("GET", "/courier/available");
    expect(all.data.some((r: { id: string }) => r.id === foreign.delivery.id)).toBe(false);
    const ready = all.data.find((r: { id: string }) => r.id === own.delivery.id);
    expect(ready.order).not.toHaveProperty("address");
    expect(ready.order).not.toHaveProperty("customer");
    expect((await courier.call("GET", `/courier/available?outletId=${other.id}`)).status).toBe(403);
    const claim = await courier.call("POST", `/deliveries/${own.delivery.id}/claim`);
    expect(claim.data.order.address).toBe("Тестовый адрес A");
    const { c: manager, user } = await userClient("OUTLET_MANAGER", { entities: [entityId] });
    await db.employee.create({ data: { userId: user.id, legalEntityId: entityId, outletId: other.id, fullName: "Тестовый управляющий", position: "Управляющий" } });
    const cabinet = await manager.call("GET", "/courier/cabinet");
    expect(cabinet.data.active.some((r: { id: string }) => r.id === own.delivery.id)).toBe(false);
    const kitchen = await manager.call("GET", "/orders/kitchen");
    expect(kitchen.data.some((r: { id: string }) => r.id === own.id)).toBe(false);
    expect(kitchen.data.some((r: { id: string }) => r.id === foreign.id)).toBe(true);
    expect((await manager.call("POST", `/deliveries/${own.delivery.id}/cash`, { collectedKop: 1000 })).status).toBe(403);
  });

  it("эмулятор работает только в демо, только со своими заказами и не выводит их в рабочие списки", async () => {
    vi.stubEnv("DELIVERY_EMULATOR_ENABLED", "1");
    vi.stubEnv("DEMO_MODE", "0");
    const make = () => owner.call("POST", "/delivery/emulator/orders", {
      source: "YANDEX_EDA", carrier: "AGGREGATOR", outletId,
      lines: [{ name: "Эмулятор хлеб", qtyMilli: 1000, priceKop: 12000 }],
    });
    expect((await make()).status).toBe(403);
    vi.stubEnv("DEMO_MODE", "1");
    const created = await make();
    expect(created.status).toBe(201);
    expect(created.data.emulator).toBe(true);
    expect(created.data.deliverySimulation).toBe(true);
    expect(created.data.paymentStatus).toBe("UNPAID");
    expect((await owner.call("GET", "/orders")).data.some((x: { id: string }) => x.id === created.data.id)).toBe(false);
    expect((await owner.call("GET", "/orders/kitchen")).data.some((x: { id: string }) => x.id === created.data.id)).toBe(false);
    const working = await owner.call("POST", "/orders", { legalEntityId: entityId, outletId, source: "YANDEX_EDA", isDelivery: true, address: "Тестовый адрес", lines: [{ name: "Обычный заказ", qtyMilli: 1000, priceKop: 12000 }] });
    expect(working.status).toBe(201);
    expect((await owner.call("POST", `/delivery/emulator/orders/${working.data.id}/advance`, { status: "ACCEPTED_BY_RESTAURANT" })).status).toBe(404);
    expect(created.data.source).toBe("YANDEX_EDA");
    expect(created.data.delivery.carrier).toBe("AGGREGATOR");
    const { c: courier } = await userClient("COURIER", { entities: [entityId] });
    await courier.call("POST", "/courier/shift/open", { outletId });
    expect((await courier.call("POST", `/deliveries/${created.data.delivery.id}/claim`)).status).toBeGreaterThanOrEqual(400);
    const skip = await owner.call("POST", `/delivery/emulator/orders/${created.data.id}/advance`, { status: "DELIVERED" });
    expect(skip.status).toBe(409);
    expect((await owner.call("POST", `/delivery/emulator/orders/${created.data.id}/advance`, { status: "ACCEPTED_BY_RESTAURANT" })).status).toBe(200);
    expect((await owner.call("POST", `/delivery/emulator/orders/${created.data.id}/advance`, { status: "COOKING" })).status).toBe(200);
    expect((await owner.call("POST", `/delivery/emulator/orders/${created.data.id}/advance`, { status: "READY" })).status).toBe(200);
    expect((await owner.call("POST", `/delivery/emulator/orders/${created.data.id}/advance`, { status: "TAKEN_BY_COURIER" })).status).toBe(200);
    const del = await owner.call("POST", `/delivery/emulator/orders/${created.data.id}/advance`, { status: "DELIVERED" });
    expect(del.status).toBe(200);
    expect(del.data.status).toBe("DONE");
    const track = await client().call("GET", `/public/track/${(await db.order.findUniqueOrThrow({ where: { id: created.data.id } })).trackingToken}`);
    expect(track.data.aggregator).toBe(true);
    expect(track.data.aggregatorName).toBe("Яндекс Еда");
    expect(track.data.courier).toBeNull();
    vi.stubEnv("DEMO_MODE", "0");
    expect((await client().call("GET", `/public/track/${created.data.trackingToken}`)).status).toBe(404);
  });

  it("отмена без причины отклоняется, с причиной — проходит", async () => {
    const o = await owner.call("POST", "/orders", {
      legalEntityId: entityId, outletId, isDelivery: true, address: "Отмена, 1",
      lines: [{ name: "Булка", qtyMilli: 1000, priceKop: 8000 }],
    });
    expect((await owner.call("POST", `/orders/${o.data.id}/status`, { status: "CANCELLED" })).status).toBe(409);
    const ok = await owner.call("POST", `/orders/${o.data.id}/status`, { status: "CANCELLED", reason: "Гость передумал" });
    expect(ok.status).toBe(200);
    expect((await owner.call("GET", `/orders/${o.data.id}`)).data.cancelReason).toBe("Гость передумал");
  });
});

async function readyDelivery(extra: Record<string, unknown> = {}) {
  const o = await owner.call("POST", "/orders", {
    legalEntityId: entityId, outletId, isDelivery: true, address: "Литейный, 5", addressLat: 59.93, addressLng: 30.32,
    lines: [{ name: `QA11 ${RUN}`, qtyMilli: 1000, priceKop: 87000 }], ...extra,
  });
  expect(o.status).toBe(201);
  for (const status of ["CONFIRMED", "IN_PRODUCTION", "READY"]) {
    expect((await owner.call("POST", `/orders/${o.data.id}/status`, { status })).status).toBe(200);
  }
  return o.data as { id: string; delivery: { id: string } };
}

describe("QA11: кабинет курьера", () => {
  it("BUG-6: «Доставлено» по наложенному платежу — только после подтверждения приёма полной суммы", async () => {
    const o = await readyDelivery({ cashToCollectKop: 87000 });
    const { c: courier } = await userClient("COURIER", { entities: [entityId] });
    expect((await courier.call("POST", "/courier/shift/open", { outletId })).status).toBe(201);
    expect((await courier.call("POST", `/deliveries/${o.delivery.id}/claim`)).status).toBe(200);
    expect((await courier.call("PATCH", `/deliveries/${o.delivery.id}`, { status: "PICKED_UP" })).status).toBe(200);
    expect((await courier.call("PATCH", `/deliveries/${o.delivery.id}`, { status: "IN_TRANSIT" })).status).toBe(200);

    const noCash = await courier.call("PATCH", `/deliveries/${o.delivery.id}`, { status: "DELIVERED" });
    expect(noCash.status).toBe(409);
    expect(noCash.data.error.code).toBe("cash_not_collected");
    expect(noCash.data.error.details).toMatchObject({ cashToCollectKop: 87000, cashCollectedKop: null });
    expect((await db.delivery.findUniqueOrThrow({ where: { id: o.delivery.id } })).status).toBe("IN_TRANSIT");
    expect((await db.order.findUniqueOrThrow({ where: { id: o.id } })).status).not.toBe("DONE");
    expect(await db.earningEntry.count({ where: { sourceId: o.delivery.id } })).toBe(0);

    expect((await courier.call("POST", `/deliveries/${o.delivery.id}/cash`, { collectedKop: 50000 })).status).toBe(200);
    const short = await courier.call("PATCH", `/deliveries/${o.delivery.id}`, { status: "DELIVERED" });
    expect(short.status).toBe(409);
    expect(short.data.error.code).toBe("cash_short");
    expect(short.data.error.details).toMatchObject({ cashToCollectKop: 87000, cashCollectedKop: 50000 });

    expect((await courier.call("POST", `/deliveries/${o.delivery.id}/cash`, { collectedKop: 87000 })).status).toBe(200);
    expect((await courier.call("PATCH", `/deliveries/${o.delivery.id}`, { status: "DELIVERED" })).status).toBe(200);
    expect((await db.order.findUniqueOrThrow({ where: { id: o.id } })).status).toBe("DONE");
  });

  it("BUG-7: порядок активных доставок не меняется после смены статуса; ожидаемый статус расходится — 409, чужая карточка не меняется", async () => {
    const a = await readyDelivery();
    const b = await readyDelivery();
    const { c: courier } = await userClient("COURIER", { entities: [entityId] });
    expect((await courier.call("POST", "/courier/shift/open", { outletId })).status).toBe(201);
    expect((await courier.call("POST", `/deliveries/${a.delivery.id}/claim`)).status).toBe(200);
    expect((await courier.call("POST", `/deliveries/${b.delivery.id}/claim`)).status).toBe(200);
    const ids = async () => ((await courier.call("GET", "/courier/cabinet")).data.active as { id: string }[]).map((d) => d.id);
    expect(await ids()).toEqual([a.delivery.id, b.delivery.id]);

    expect((await courier.call("PATCH", `/deliveries/${a.delivery.id}`, { status: "PICKED_UP", expectedStatus: "ASSIGNED" })).status).toBe(200);
    expect(await ids()).toEqual([a.delivery.id, b.delivery.id]);

    // Устаревшая карточка: клиент думает, что доставка ещё «Назначена», а её уже забрали.
    const stale = await courier.call("PATCH", `/deliveries/${a.delivery.id}`, { status: "IN_TRANSIT", expectedStatus: "ASSIGNED" });
    expect(stale.status).toBe(409);
    expect(stale.data.error.code).toBe("delivery_status_changed");
    expect(stale.data.error.details).toMatchObject({ deliveryId: a.delivery.id, currentStatus: "PICKED_UP" });
    expect((await db.delivery.findUniqueOrThrow({ where: { id: a.delivery.id } })).status).toBe("PICKED_UP");
    expect((await db.delivery.findUniqueOrThrow({ where: { id: b.delivery.id } })).status).toBe("ASSIGNED");

    const mgr = await owner.call("PATCH", `/deliveries/${b.delivery.id}`, { status: "PROBLEM", expectedStatus: "PICKED_UP", problemReason: "x" });
    expect(mgr.status).toBe(409);
    expect(mgr.data.error.code).toBe("delivery_status_changed");
  });
});

describe("QA11: подтверждение наличных обязательно для всех путей в «Доставлено»", () => {
  it("руководитель и собственник не закрывают наложенный платёж без приёма суммы; приём записывается с именем того, кто его подтвердил", async () => {
    const { c: manager, user: mgr } = await userClient("OUTLET_MANAGER", { entities: [entityId], outletId });
    // 1) ручка менеджера (PATCH) — и для управляющего, и для собственника
    const a = await readyDelivery({ cashToCollectKop: 87000 });
    for (const who of [manager, owner]) {
      const denied = await who.call("PATCH", `/deliveries/${a.delivery.id}`, { status: "DELIVERED" });
      expect(denied.status).toBe(409);
      expect(denied.data.error.code).toBe("cash_not_collected");
      expect(denied.data.error.details).toMatchObject({ cashToCollectKop: 87000, cashCollectedKop: null });
    }
    expect((await db.delivery.findUniqueOrThrow({ where: { id: a.delivery.id } })).status).not.toBe("DELIVERED");
    expect((await db.order.findUniqueOrThrow({ where: { id: a.id } })).status).not.toBe("DONE");

    // 2) смена статуса заказа на «Выполнен» тоже двигает доставку в DELIVERED
    const viaOrder = await owner.call("POST", `/orders/${a.id}/status`, { status: "DONE" });
    expect(viaOrder.status).toBe(409);
    expect(viaOrder.data.error.code).toBe("cash_not_collected");
    expect((await db.delivery.findUniqueOrThrow({ where: { id: a.delivery.id } })).status).not.toBe("DELIVERED");

    // 3) приём меньшей суммы не открывает путь
    expect((await manager.call("POST", `/deliveries/${a.delivery.id}/cash`, { collectedKop: 50000 })).status).toBe(200);
    const short = await manager.call("PATCH", `/deliveries/${a.delivery.id}`, { status: "DELIVERED" });
    expect(short.status).toBe(409);
    expect(short.data.error.code).toBe("cash_short");

    // 4) руководитель подтверждает полную сумму: в журнале видно, кто принял и сколько
    expect((await manager.call("POST", `/deliveries/${a.delivery.id}/cash`, { collectedKop: 87000 })).status).toBe(200);
    const log = await db.auditLog.findFirstOrThrow({ where: { action: "delivery.cash", entityId: a.delivery.id }, orderBy: { createdAt: "desc" } });
    expect(log.userId).toBe(mgr.id);
    expect(log.after).toMatchObject({ collectedKop: 87000, confirmedById: mgr.id, confirmedByRole: "OUTLET_MANAGER", byCourier: false });
    expect((await manager.call("PATCH", `/deliveries/${a.delivery.id}`, { status: "DELIVERED" })).status).toBe(200);
    expect((await db.order.findUniqueOrThrow({ where: { id: a.id } })).status).toBe("DONE");

    // 5) заказ → «Выполнен» после приёма наличных проходит
    const b = await readyDelivery({ cashToCollectKop: 87000 });
    expect((await owner.call("POST", `/deliveries/${b.delivery.id}/cash`, { collectedKop: 87000 })).status).toBe(200);
    expect((await owner.call("POST", `/orders/${b.id}/status`, { status: "DONE" })).status).toBe(200);
    expect((await db.delivery.findUniqueOrThrow({ where: { id: b.delivery.id } })).status).toBe("DELIVERED");

    // 6) доставка без наложенного платежа закрывается как раньше
    const c0 = await readyDelivery();
    expect((await owner.call("PATCH", `/deliveries/${c0.delivery.id}`, { status: "DELIVERED" })).status).toBe(200);
  });

  it("курьер, принявший наличные, отмечается в журнале как курьер; заказ агрегатора проверку не проходит (деньги у агрегатора)", async () => {
    const o = await readyDelivery({ cashToCollectKop: 87000 });
    const { c: courier, user } = await userClient("COURIER", { entities: [entityId] });
    expect((await courier.call("POST", "/courier/shift/open", { outletId })).status).toBe(201);
    expect((await courier.call("POST", `/deliveries/${o.delivery.id}/claim`)).status).toBe(200);
    expect((await courier.call("POST", `/deliveries/${o.delivery.id}/cash`, { collectedKop: 87000 })).status).toBe(200);
    const log = await db.auditLog.findFirstOrThrow({ where: { action: "delivery.cash", entityId: o.delivery.id }, orderBy: { createdAt: "desc" } });
    expect(log.after).toMatchObject({ collectedKop: 87000, confirmedById: user.id, byCourier: true });
    const agg = await readyDelivery({ cashToCollectKop: 87000, carrier: "AGGREGATOR" });
    expect((await owner.call("PATCH", `/deliveries/${agg.delivery.id}`, { status: "DELIVERED" })).status).toBe(200);
  });
});

describe("QA11: курьер меняет статусы строго по порядку", () => {
  async function claimed() {
    const o = await readyDelivery();
    const { c: courier } = await userClient("COURIER", { entities: [entityId] });
    expect((await courier.call("POST", "/courier/shift/open", { outletId })).status).toBe(201);
    expect((await courier.call("POST", `/deliveries/${o.delivery.id}/claim`)).status).toBe(200);
    const go = (status: string, extra: Record<string, unknown> = {}) => courier.call("PATCH", `/deliveries/${o.delivery.id}`, { status, ...extra });
    return { o, courier, go };
  }

  it("«В пути» и «Доставлено» нельзя пропустить: 409 delivery_invalid_transition с from/to/allowed; кабинет отдаёт allowedStatuses", async () => {
    const { o, courier, go } = await claimed();
    const skip = await go("IN_TRANSIT");
    expect(skip.status).toBe(409);
    expect(skip.data.error.code).toBe("delivery_invalid_transition");
    expect(skip.data.error.details).toEqual({ deliveryId: o.delivery.id, from: "ASSIGNED", to: "IN_TRANSIT", allowed: ["PICKED_UP", "PROBLEM"] });
    expect((await go("DELIVERED")).data.error.code).toBe("delivery_invalid_transition");
    expect((await db.delivery.findUniqueOrThrow({ where: { id: o.delivery.id } })).status).toBe("ASSIGNED");
    const cab = async () => (await courier.call("GET", "/courier/cabinet")).data.active.find((x: { id: string }) => x.id === o.delivery.id);
    expect((await cab()).allowedStatuses).toEqual(["PICKED_UP", "PROBLEM"]);

    expect((await go("PICKED_UP")).status).toBe(200);
    expect((await cab()).allowedStatuses).toEqual(["IN_TRANSIT", "PROBLEM"]);
    const skipToEnd = await go("DELIVERED");
    expect(skipToEnd.status).toBe(409);
    expect(skipToEnd.data.error.details).toMatchObject({ from: "PICKED_UP", to: "DELIVERED", allowed: ["IN_TRANSIT", "PROBLEM"] });
    expect((await go("IN_TRANSIT")).status).toBe(200);
    expect((await go("PICKED_UP")).status).toBe(409); // назад курьер не ходит
    expect((await cab()).allowedStatuses).toEqual(["DELIVERED", "FAILED", "PROBLEM"]);
    expect((await go("DELIVERED")).status).toBe(200);
    expect((await go("IN_TRANSIT")).data.error.details).toMatchObject({ from: "DELIVERED", allowed: [] });
  });

  it("«Проблема» доступна на любом активном шаге, возобновить можно только с того места, где остановились", async () => {
    const early = await claimed();
    expect((await early.go("PROBLEM", { problemReason: "Не дозвонился" })).status).toBe(200);
    const bad = await early.go("IN_TRANSIT");
    expect(bad.status).toBe(409);
    expect(bad.data.error.details).toMatchObject({ from: "PROBLEM", to: "IN_TRANSIT", allowed: ["PICKED_UP", "FAILED"] });
    expect((await early.go("PICKED_UP")).status).toBe(200);

    const late = await claimed();
    expect((await late.go("PICKED_UP")).status).toBe(200);
    expect((await late.go("IN_TRANSIT")).status).toBe(200);
    expect((await late.go("PROBLEM", { problemReason: "Закрыт подъезд" })).status).toBe(200);
    expect((await late.go("DELIVERED")).data.error.code).toBe("delivery_invalid_transition");
    expect((await late.go("IN_TRANSIT")).status).toBe(200);
    expect((await late.go("FAILED")).status).toBe(200);
  });

  it("руководитель и отмена не затронуты: можно ставить любой статус, отменять и возвращать", async () => {
    const { o, go } = await claimed();
    expect((await owner.call("PATCH", `/deliveries/${o.delivery.id}`, { status: "IN_TRANSIT", courierId: undefined })).status).toBe(200);
    expect((await owner.call("PATCH", `/deliveries/${o.delivery.id}`, { status: "CANCELLED", comment: "Клиент отказался" })).status).toBe(200);
    expect((await go("PICKED_UP")).status).toBeGreaterThanOrEqual(400); // курьеру отменённая доставка недоступна
  });
});
