import { beforeAll, describe, expect, it } from "vitest";
import { client, ownerClient, PASSWORD, userClient, type Client } from "../support/api";
import { db } from "@/server/db";
import { totpCode } from "@/server/auth/totp";
import { resetRateLimits } from "@/server/rate-limit";

const RUN = Date.now().toString(36);
let owner: Client;
let entityId: string;
let outletId: string;
let whRaw: string;
let whShop: string;
let flour: string;
let water: string;
let salt: string;

const ids = <T extends { id: string }>(r: { data: T }) => r.data.id;

beforeAll(async () => {
  owner = await ownerClient();
  entityId = (await db.legalEntity.findFirstOrThrow({ orderBy: { createdAt: "asc" } })).id;
  outletId = (await db.outlet.findFirstOrThrow({ where: { legalEntityId: entityId } })).id;
  whRaw = ids(await owner.call("POST", "/warehouses", { legalEntityId: entityId, name: `Сырьё ${RUN}` }));
  whShop = ids(await owner.call("POST", "/warehouses", { legalEntityId: entityId, outletId, name: `Магазин ${RUN}` }));
  flour = ids(await owner.call("POST", "/stock-items", { name: `Мука ${RUN}`, kind: "RAW", unit: "кг", minQtyMilli: 50_000 }));
  water = ids(await owner.call("POST", "/stock-items", { name: `Вода ${RUN}`, kind: "RAW", unit: "л", costKop: 0 }));
  salt = ids(await owner.call("POST", "/stock-items", { name: `Соль ${RUN}`, kind: "RAW", unit: "кг" }));
});

describe("склад", () => {
  it("приход обновляет цену, расход не уводит в минус, перемещение меняет остатки складов", async () => {
    const rc = await owner.call("POST", "/stock/movements", { type: "RECEIPT", warehouseId: whRaw, itemId: flour, qtyMilli: 100_000, unitCostKop: 6_000, date: "2026-11-01", batchCode: "M-1", expiryDate: "2026-11-30" });
    expect(rc.status).toBe(201);
    expect((await db.stockItem.findUniqueOrThrow({ where: { id: flour } })).costKop).toBe(BigInt(6000));
    const tooMuch = await owner.call("POST", "/stock/movements", { type: "ISSUE", warehouseId: whRaw, itemId: flour, qtyMilli: 100_001, date: "2026-11-02" });
    expect(tooMuch.status).toBe(400);
    const tr = await owner.call("POST", "/stock/movements", { type: "TRANSFER", warehouseId: whRaw, toWarehouseId: whShop, itemId: flour, qtyMilli: 10_000, date: "2026-11-02" });
    expect(tr.status).toBe(201);
    const wo = await owner.call("POST", "/stock/movements", { type: "WRITE_OFF", warehouseId: whShop, itemId: flour, qtyMilli: 1_000, date: "2026-11-03" });
    expect(wo.status).toBe(400); // причина обязательна
    expect((await owner.call("POST", "/stock/movements", { type: "WRITE_OFF", warehouseId: whShop, itemId: flour, qtyMilli: 1_000, date: "2026-11-03", reason: "Порча упаковки" })).status).toBe(201);
    const st = await owner.call("GET", "/stock");
    const row = st.data.items.find((i: { id: string }) => i.id === flour);
    expect(row.onHandMilli).toBe(99_000);
    expect(row.perWarehouse[whRaw]).toBe(90_000);
    expect(row.perWarehouse[whShop]).toBe(9_000);
    expect(row.valueKop).toBe(594_000);
    expect(row.belowMin).toBe(false);
  });

  it("инвентаризация проводит расхождения корректировкой и не проводится дважды", async () => {
    await owner.call("POST", "/stock/movements", { type: "RECEIPT", warehouseId: whRaw, itemId: salt, qtyMilli: 5_000, unitCostKop: 3_000, date: "2026-11-01" });
    const st = await owner.call("POST", "/stocktakes", { warehouseId: whRaw, date: "2026-11-05" });
    expect(st.status).toBe(201);
    expect((await owner.call("PATCH", `/stocktakes/${st.data.id}`, { lines: [{ itemId: salt, actualMilli: 4_500 }] })).status).toBe(200);
    const post = await owner.call("POST", `/stocktakes/${st.data.id}/post`);
    expect(post.data.adjustments).toBe(1);
    expect((await owner.call("POST", `/stocktakes/${st.data.id}/post`)).status).toBe(409);
    const row = (await owner.call("GET", "/stock")).data.items.find((i: { id: string }) => i.id === salt);
    expect(row.onHandMilli).toBe(4_500);
  });
});

describe("техкарты и производство", () => {
  let productId: string;
  let recipeId: string;

  it("калькулятор: себестоимость, пекарские проценты, гидратация, рекомендуемая цена", async () => {
    productId = ids(await owner.call("POST", "/products", { name: `Чиабатта ${RUN}`, priceKop: 25_000, unit: "шт" }));
    const r = await owner.call("POST", "/recipes", {
      name: `Чиабатта ${RUN}`, productId, status: "ACTIVE", yieldQty: 10, packagingCostKop: 1_000, targetMarginBp: 6000,
      ingredients: [{ itemId: flour, qtyMilli: 1_000, role: "FLOUR" }, { itemId: water, qtyMilli: 750, role: "WATER" }, { itemId: salt, qtyMilli: 20, role: "OTHER" }],
    });
    expect(r.status).toBe(201);
    recipeId = r.data.id;
    // мука 1 кг × 60 ₽ = 6000, вода 0, соль 0,02 × 30 ₽ = 60, упаковка 1000 → 7060 / 10 = 706
    expect(r.data.cost.rawCostKop).toBe(6_060);
    expect(r.data.cost.unitCostKop).toBe(706);
    expect(r.data.cost.hydrationBp).toBe(7_500);
    expect(r.data.cost.ingredients[2].bakersBp).toBe(200);
    expect(r.data.cost.recommendedPriceKop).toBe(1_765);
    const products = await owner.call("GET", "/products");
    const p = products.data.find((x: { id: string }) => x.id === productId);
    expect(p.costSource).toBe("recipe");
    expect(p.marginBp).toBe(Math.round(((25_000 - 706) * 10000) / 25_000));
  });

  it("новая версия — черновик, активная версия архивирует предыдущую", async () => {
    const v2 = await owner.call("POST", `/recipes/${recipeId}/versions`);
    expect(v2.status).toBe(201);
    expect(v2.data.version).toBe(2);
    expect(v2.data.status).toBe("DRAFT");
    const body = { ...v2.data, status: "ACTIVE", ingredients: v2.data.ingredients.map((i: { itemId: string; qtyMilli: number; role: string }) => ({ itemId: i.itemId, qtyMilli: i.qtyMilli, role: i.role })) };
    const act = await owner.call("PATCH", `/recipes/${v2.data.id}`, {
      name: body.name, productId: body.productId, status: "ACTIVE", yieldQty: body.yieldQty, packagingCostKop: body.packagingCostKop, targetMarginBp: body.targetMarginBp, ingredients: body.ingredients,
    });
    expect(act.status).toBe(200);
    expect((await db.recipe.findUniqueOrThrow({ where: { id: recipeId } })).status).toBe("ARCHIVED");
    recipeId = v2.data.id;
  });

  it("выпуск списывает сырьё, приходует готовую продукцию и сохраняет себестоимость партии", async () => {
    await owner.call("POST", `/products/${productId}/stock-item`);
    await owner.call("POST", "/stock/movements", { type: "RECEIPT", warehouseId: whRaw, itemId: water, qtyMilli: 10_000, date: "2026-11-01" });
    const t = await owner.call("POST", "/production", { legalEntityId: entityId, warehouseId: whRaw, date: "2026-11-10", recipeId, plannedQty: 20 });
    expect(t.status).toBe(201);
    const needs = await owner.call("GET", "/production/needs?from=2026-11-10&to=2026-11-10");
    expect(needs.data.find((n: { itemId: string }) => n.itemId === flour).qtyMilli).toBe(2_000);
    const done = await owner.call("POST", `/production/${t.data.id}/complete`, { actualQty: 18, defectQty: 2, batchCode: `B-${RUN}` });
    expect(done.status).toBe(200);
    expect(done.data.status).toBe("DONE");
    expect(done.data.batchCostKop).toBe(14_120);
    expect(done.data.unitCostKop).toBe(784);
    const rows = (await owner.call("GET", "/stock")).data.items;
    expect(rows.find((i: { id: string }) => i.id === flour).perWarehouse[whRaw]).toBe(88_000);
    const fin = await db.stockItem.findUniqueOrThrow({ where: { productId } });
    expect(rows.find((i: { id: string }) => i.id === fin.id).onHandMilli).toBe(18_000);
    expect((await owner.call("POST", `/production/${t.data.id}/complete`, { actualQty: 1 })).status).toBe(409);
  });

  it("пекарь видит задания без себестоимости и не видит техкарты", async () => {
    const { c } = await userClient("BAKER", { entities: [entityId] });
    expect((await c.call("GET", "/recipes")).status).toBe(403);
    const list = await c.call("GET", "/production?from=2026-11-10&to=2026-11-10");
    expect(list.status).toBe(200);
    expect(list.data.every((t: { unitCostKop: number | null }) => t.unitCostKop === null)).toBe(true);
  });
});

describe("закупки", () => {
  it("заявка: черновик → подтверждение ответственным → приёмка с приходом и расходом к оплате", async () => {
    const supplierId = ids(await owner.call("POST", "/suppliers", { name: `Мельница ${RUN}` }));
    const { c: keeper } = await userClient("STOREKEEPER", { entities: [entityId] });
    const po = await keeper.call("POST", "/purchase-orders", { legalEntityId: entityId, supplierId, warehouseId: whRaw, date: "2026-11-11", lines: [{ itemId: flour, qtyMilli: 50_000, priceKop: 6_500 }] });
    expect(po.status).toBe(201);
    expect(po.data.totalKop).toBe(325_000);
    expect((await keeper.call("POST", `/purchase-orders/${po.data.id}/approve`)).status).toBe(403);
    expect((await keeper.call("POST", `/purchase-orders/${po.data.id}/receive`, { date: "2026-11-12", lines: [{ lineId: po.data.lines[0].id, qtyMilli: 50_000 }] })).status).toBe(409);
    expect((await owner.call("POST", `/purchase-orders/${po.data.id}/approve`)).data.status).toBe("APPROVED");
    const acc = await owner.call("POST", "/accounts", { legalEntityId: entityId, name: `Счёт закупок ${RUN}`, type: "BANK", openingDate: "2026-01-01" });
    const rec = await owner.call("POST", `/purchase-orders/${po.data.id}/receive`, { date: "2026-11-12", lines: [{ lineId: po.data.lines[0].id, qtyMilli: 50_000, batchCode: "P-1" }], createExpense: true, accountId: acc.data.id });
    expect(rec.status).toBe(200);
    expect(rec.data.status).toBe("RECEIVED");
    expect((await db.stockItem.findUniqueOrThrow({ where: { id: flour } })).costKop).toBe(BigInt(6500));
    const tx = await db.transaction.findFirst({ where: { accountId: acc.data.id } });
    expect(tx?.amountKop).toBe(BigInt(325_000));
    expect(tx?.status).toBe("PLANNED");
    const hist = await owner.call("GET", `/stock-items/${flour}/prices`);
    expect(hist.data.length).toBeGreaterThanOrEqual(2);
  });

  it("рекомендации учитывают минимальный остаток", async () => {
    const item = ids(await owner.call("POST", "/stock-items", { name: `Дрожжи ${RUN}`, unit: "кг", minQtyMilli: 2_000 }));
    const rec = await owner.call("GET", "/purchase-orders/recommendations");
    expect(rec.data.find((r: { itemId: string }) => r.itemId === item).recommendMilli).toBe(2_000);
  });
});

describe("продажи", () => {
  it("ручной чек и импорт отчёта кассы без дублей, аналитика", async () => {
    const s = await owner.call("POST", "/sales", { outletId, soldAt: "2026-11-20T09:15:00+03:00", totalKop: 50_000, paymentMethod: "CARD", lines: [{ name: `Багет ${RUN}`, qtyMilli: 2_000, amountKop: 50_000 }] });
    expect(s.status).toBe(201);
    const csv = `Дата;Время;Чек;Товар;Категория;Количество;Сумма;Оплата\n20.11.2026;10:05;A${RUN};Круассан ${RUN};Выпечка;2;360;карта\n20.11.2026;10:05;A${RUN};Кофе;Напитки;1;250;карта\n20.11.2026;18:40;B${RUN};Круассан ${RUN};Выпечка;1;180;наличные\n`;
    const make = (commit: boolean) => {
      const f = new FormData();
      f.set("file", new File([csv], "report.csv", { type: "text/csv" }));
      f.set("outletId", outletId);
      f.set("commit", String(commit));
      return f;
    };
    const prev = await owner.call("POST", "/sales/import", make(false));
    expect(prev.data.total).toBe(2);
    expect(prev.data.revenueKop).toBe(79_000);
    const first = await owner.call("POST", "/sales/import", make(true));
    expect(first.data.created).toBe(2);
    const again = await owner.call("POST", "/sales/import", make(true));
    expect(again.data.duplicates).toBe(2);
    expect(again.data.created).toBe(0);
    const an = await owner.call("GET", `/sales/analytics?from=2026-11-20&to=2026-11-20&outletId=${outletId}`);
    expect(an.data.byHour[10]).toBeGreaterThanOrEqual(61_000);
    expect(an.data.byPayment.find((p: { method: string }) => p.method === "CASH").kop).toBeGreaterThanOrEqual(18_000);
    expect(an.data.abcxyz).toBeNull(); // мало данных для ABC/XYZ
  });

  it("продавец не видит финансы, но вносит продажи", async () => {
    const { c } = await userClient("SELLER", { entities: [entityId] });
    expect((await c.call("GET", "/finance/report")).status).toBe(403);
    expect((await c.call("POST", "/sales", { outletId, soldAt: "2026-11-21T10:00:00+03:00", totalKop: 1_000 })).status).toBe(201);
  });
});

describe("заказы, доставка, клиенты, маркетинг", () => {
  it("клиент: контакты без согласия на ПДн не сохраняются", async () => {
    const bad = await owner.call("POST", "/customers", { name: `Клиент ${RUN}`, phone: "+7 900 000-00-00" });
    expect(bad.status).toBe(400);
    const ok = await owner.call("POST", "/customers", { name: `Клиент ${RUN}`, phone: "+7 900 000-00-00", pdConsent: true });
    expect(ok.status).toBe(201);
    expect(ok.data.pdConsentAt).toBeTruthy();
  });

  it("промокод, зона доставки, курьер меняет только свою доставку", async () => {
    const point = await db.outlet.findFirstOrThrow({ where: { legalEntityId: entityId } });
    const promo = await owner.call("POST", "/promo-codes", { code: `HLEB${RUN}`.toUpperCase().slice(0, 20), discountBp: 1000, maxUses: 1 });
    expect(promo.status).toBe(201);
    const zone = ids(await owner.call("POST", "/delivery-zones", { name: `Приморский ${RUN}`, priceKop: 20_000, minOrderKop: 50_000 }));
    const small = await owner.call("POST", "/orders", { legalEntityId: entityId, isDelivery: true, address: "ул. Тестовая, 1", zoneId: zone, lines: [{ name: "Хлеб", qtyMilli: 1_000, priceKop: 10_000 }] });
    expect(small.status).toBe(400);
    const o = await owner.call("POST", "/orders", { legalEntityId: entityId, isDelivery: true, outletId: point.id, address: "ул. Тестовая, 1", zoneId: zone, promoCode: promo.data.code, lines: [{ name: "Торт", qtyMilli: 1_000, priceKop: 100_000 }] });
    expect(o.status).toBe(201);
    expect(o.data.discountKop).toBe(10_000);
    expect(o.data.deliveryFeeKop).toBe(20_000);
    expect(o.data.totalKop).toBe(110_000);
    const reuse = await owner.call("POST", "/orders", { legalEntityId: entityId, promoCode: promo.data.code, lines: [{ name: "Торт", qtyMilli: 1_000, priceKop: 100_000 }] });
    expect(reuse.status).toBe(400);
    expect((await owner.call("POST", `/orders/${o.data.id}/status`, { status: "DONE" })).status).toBe(409);
    const { c: courier, user } = await userClient("COURIER", { entities: [entityId] });
    expect((await courier.call("GET", "/orders")).status).toBe(403);
    expect((await courier.call("GET", "/deliveries")).data.length).toBe(0);
    expect((await owner.call("PATCH", `/deliveries/${o.data.delivery.id}`, { courierId: user.id, status: "PLANNED" })).status).toBe(200);
    expect((await courier.call("GET", "/deliveries")).data.length).toBe(0);
    expect((await courier.call("POST", "/courier/shift/open", { outletId: point.id })).status).toBe(201);
    const mine = await courier.call("GET", "/deliveries");
    expect(mine.data.length).toBe(1);
    expect(mine.data[0].status).toBe("ASSIGNED");
    expect((await courier.call("PATCH", `/deliveries/${o.data.delivery.id}`, { courierId: null, status: "CANCELLED" })).status).toBe(403);
    const step = (status: string) => courier.call("PATCH", `/deliveries/${o.data.delivery.id}`, { courierId: null, status });
    expect((await step("DELIVERED")).data.error.code).toBe("delivery_invalid_transition"); // шаги не пропускаются (QA11)
    for (const status of ["PICKED_UP", "IN_TRANSIT", "DELIVERED"]) expect((await step(status)).status, status).toBe(200);
    expect((await owner.call("GET", `/orders/${o.data.id}`)).data.status).toBe("DONE");
  });

  it("публичное API сайта: без ключа 401, заказ идемпотентен по externalId", async () => {
    process.env.SITE_API_KEY = "test-site-key-0123456789abcdef";
    const anon = client();
    expect((await anon.call("GET", "/public/catalog")).status).toBe(401);
    const h = { "x-api-key": "test-site-key-0123456789abcdef" };
    expect((await anon.call("GET", "/public/catalog", undefined, h)).status).toBe(200);
    const body = { externalId: `site-${RUN}`, lines: [{ name: "Хлеб", qtyMilli: 1_000, priceKop: 15_000 }], customer: { name: "Покупатель", phone: "+79000000001", pdConsent: true } };
    const a = await anon.call("POST", "/public/orders", body, h);
    expect(a.status).toBe(201);
    const b = await anon.call("POST", "/public/orders", body, h);
    expect(b.data.duplicate).toBe(true);
    expect(b.data.number).toBe(a.data.number);
    expect((await anon.call("GET", `/public/orders/site-${RUN}`, undefined, h)).data.status).toBe("NEW");
    delete process.env.SITE_API_KEY;
  });
});

describe("сотрудники, документы, задачи", () => {
  it("ставка скрыта без права staff.pay; табель считает часы", async () => {
    const e = await owner.call("POST", "/employees", { legalEntityId: entityId, outletId, fullName: `Сотрудник ${RUN}`, position: "Пекарь", payType: "HOURLY", rateKop: 30_000 });
    expect(e.status).toBe(201);
    expect((await owner.call("POST", "/shifts", { employeeId: e.data.id, date: "2026-11-15", startTime: "06:00", endTime: "14:30", breakMinutes: 30, status: "DONE" })).status).toBe(201);
    const ts = await owner.call("GET", "/timesheet?from=2026-11-15&to=2026-11-15");
    const row = ts.data.find((r: { employeeId: string }) => r.employeeId === e.data.id);
    expect(row.minutes).toBe(480);
    expect(row.accrualKop).toBe(240_000);
    const { c } = await userClient("OUTLET_MANAGER", { entities: [entityId], outletId });
    const seen = await c.call("GET", `/employees/${e.data.id}`);
    expect(seen.data.rateKop).toBeNull();
    const upd = await c.call("PATCH", `/employees/${e.data.id}`, { position: "Старший пекарь", rateKop: 1 });
    expect(upd.status).toBe(200);
    expect((await db.employee.findUniqueOrThrow({ where: { id: e.data.id } })).rateKop).toBe(BigInt(30_000));
  });

  it("документы и задачи пишутся в журнал", async () => {
    const d = await owner.call("POST", "/documents", { title: `Договор аренды ${RUN}`, type: "LEASE", validUntil: "2027-12-31" });
    expect(d.status).toBe(201);
    const t = await owner.call("POST", "/work-tasks", { title: `Задача ${RUN}`, priority: "HIGH" });
    const done = await owner.call("PATCH", `/work-tasks/${t.data.id}`, { status: "DONE" });
    expect(done.data.completedAt).toBeTruthy();
    expect(await db.auditLog.count({ where: { entityId: d.data.id, action: "documents.created" } })).toBe(1);
  });
});

describe("задачи, поиск, уведомления", () => {
  it("исполнитель без tasks.edit меняет статус только своей задачи", async () => {
    const { c, user } = await userClient("COURIER");
    const mine = await owner.call("POST", "/work-tasks", { title: `Моя ${RUN}`, assigneeId: user.id, dueDate: "2026-01-01" });
    const other = await owner.call("POST", "/work-tasks", { title: `Чужая ${RUN}` });
    const ok = await c.call("POST", `/work-tasks/${mine.data.id}/status`, { status: "DONE" });
    expect(ok.status).toBe(200);
    expect(ok.data.completedAt).toBeTruthy();
    expect((await c.call("POST", `/work-tasks/${other.data.id}/status`, { status: "DONE" })).status).toBe(403);
    expect((await c.call("PATCH", `/work-tasks/${mine.data.id}`, { title: "x" })).status).toBe(403);
  });

  it("продавец не создаёт задачи, видит только свои и отмечает их готовность", async () => {
    const { c, user } = await userClient("SELLER", { entities: [entityId] });
    const mine = await owner.call("POST", "/work-tasks", { title: `Продавцу ${RUN}`, assigneeId: user.id });
    const other = await owner.call("POST", "/work-tasks", { title: `Чужая продавцу ${RUN}` });
    expect((await c.call("POST", "/work-tasks", { title: `Сам создал ${RUN}` })).status).toBe(403);
    const list = await c.call<{ id: string }[]>("GET", "/work-tasks");
    expect(list.status).toBe(200);
    const ids = list.data.map((t) => t.id);
    expect(ids).toContain(mine.data.id);
    expect(ids).not.toContain(other.data.id);
    expect((await c.call("GET", `/work-tasks/${other.data.id}`)).status).toBe(404);
    const done = await c.call("POST", `/work-tasks/${mine.data.id}/status`, { status: "DONE" });
    expect(done.status).toBe(200);
    expect(done.data.completedAt).toBeTruthy();
    expect((await c.call("POST", `/work-tasks/${other.data.id}/status`, { status: "DONE" })).status).toBe(403);
    expect((await c.call("PATCH", `/work-tasks/${mine.data.id}`, { title: "x" })).status).toBe(403);
    expect((await c.call("DELETE", `/work-tasks/${mine.data.id}`)).status).toBe(403);
  });

  it("индивидуальное разрешение tasks.edit позволяет продавцу создавать и видеть чужие задачи", async () => {
    const { c, user } = await userClient("SELLER", { entities: [entityId] });
    expect((await owner.call("PATCH", `/users/${user.id}`, { permissions: [{ permission: "tasks.edit", effect: "ALLOW" }] })).status).toBe(200);
    expect((await c.call("GET", "/work-tasks")).status).toBe(401);
    expect((await c.call("POST", "/auth/login", { email: user.email, password: PASSWORD })).status).toBe(200);
    const created = await c.call("POST", "/work-tasks", { title: `По разрешению ${RUN}` });
    expect(created.status).toBe(201);
    const other = await owner.call("POST", "/work-tasks", { title: `Видна с edit ${RUN}` });
    const list = await c.call<{ id: string }[]>("GET", "/work-tasks");
    expect(list.data.some((t) => t.id === other.data.id)).toBe(true);
    expect((await c.call("DELETE", `/work-tasks/${created.data.id}`)).status).toBe(200);
  });

  it("глобальный поиск находит операционные объекты с учётом прав; уведомления видят сроки документов", async () => {
    await owner.call("POST", "/documents", { title: `Санпаспорт ${RUN}`, type: "OTHER", validUntil: "2026-01-10" });
    const s = await owner.call("GET", `/search?q=${encodeURIComponent(`Мука ${RUN}`)}`);
    expect(s.data.some((r: { type: string }) => r.type === "Номенклатура склада")).toBe(true);
    const { c } = await userClient("COURIER");
    expect((await c.call("GET", `/search?q=${encodeURIComponent(`Мука ${RUN}`)}`)).data).toHaveLength(0);
    const n = await owner.call("GET", "/notifications");
    expect(n.data.some((x: { id: string }) => x.id === "docs-exp")).toBe(true);
  });
});

describe("финплан", () => {
  it("план-факт бюджета показывает перерасход", async () => {
    const cat = await db.financeCategory.findFirstOrThrow({ where: { name: "Упаковка", kind: "EXPENSE" } });
    const acc = await owner.call("POST", "/accounts", { legalEntityId: entityId, name: `Бюджет ${RUN}`, type: "CASH", openingDate: "2026-01-01" });
    const month = "2026-10";
    const before = await owner.call("GET", `/finance/budget-report?month=${month}`);
    const prevFact = before.data.rows.find((r: { categoryId: string }) => r.categoryId === cat.id)?.actualKop ?? 0;
    await owner.call("POST", "/finance-budgets", { legalEntityId: entityId, categoryId: cat.id, month, plannedKop: 1 });
    await owner.call("POST", "/transactions", { legalEntityId: entityId, accountId: acc.data.id, kind: "EXPENSE", status: "COMPLETED", amountKop: 5_000, date: "2026-10-15", description: "Коробки", categoryId: cat.id });
    const r = await owner.call("GET", `/finance/budget-report?month=${month}`);
    const row = r.data.rows.find((x: { categoryId: string }) => x.categoryId === cat.id);
    expect(row.actualKop - prevFact).toBe(5_000);
    expect(row.over).toBe(true);
    const bs = await owner.call("GET", "/finance/balance-sheet");
    expect(bs.status).toBe(200);
    expect(bs.data.equity).toBe(bs.data.assets - bs.data.liabilities);
  });

  it("без legalEntityId берёт юрлицо из точки, иначе первое доступное; чужая точка отклоняется", async () => {
    const cat = await db.financeCategory.findFirstOrThrow({ where: { name: "Упаковка", kind: "EXPENSE" } });
    const month = "2026-11";

    const byOutlet = await owner.call("POST", "/finance-budgets", {
      categoryId: cat.id, month, plannedKop: 1_000_000, outletId, comment: `из точки ${RUN}`,
    });
    expect(byOutlet.status).toBe(201);
    expect(byOutlet.data.legalEntityId).toBe(entityId);
    expect(byOutlet.data.outletId).toBe(outletId);

    const noOutlet = await owner.call("POST", "/finance-budgets", {
      categoryId: cat.id, month, plannedKop: 500_000, comment: `без точки ${RUN}`,
    });
    expect(noOutlet.status).toBe(201);
    expect(noOutlet.data.legalEntityId).toBe(entityId);
    expect(noOutlet.data.outletId).toBeNull();

    const other = await owner.call("POST", "/legal-entities", { name: `Юрлицо ${RUN}` });
    expect(other.status).toBe(201);
    const otherOutlet = await owner.call("POST", "/outlets", { legalEntityId: other.data.id, name: `Точка ${RUN}`, city: "Санкт-Петербург" });
    expect(otherOutlet.status).toBe(201);
    const derived = await owner.call("POST", "/finance-budgets", {
      categoryId: cat.id, month, plannedKop: 700_000, outletId: otherOutlet.data.id, comment: `другое юрлицо ${RUN}`,
    });
    expect(derived.status).toBe(201);
    expect(derived.data.legalEntityId).toBe(other.data.id);

    const mismatch = await owner.call("POST", "/finance-budgets", {
      legalEntityId: entityId, categoryId: cat.id, month, plannedKop: 100_000, outletId: otherOutlet.data.id,
    });
    expect(mismatch.status).toBe(400);
    expect(mismatch.data.error.message).toMatch(/юрлиц/i);

    const employee = await owner.call("POST", "/employees", {
      fullName: `Кассир ${RUN}`, position: "Продавец-кассир", payType: "HOURLY", outletId,
    });
    expect(employee.status).toBe(201);
    expect(employee.data.legalEntityId).toBe(entityId);
    expect(employee.data.outletId).toBe(outletId);
  });
});

describe("безопасность: восстановление, резервные коды, лимиты", () => {
  it("без SMTP ответ одинаковый и письмо не отправляется; администратор выдаёт одноразовую ссылку", async () => {
    const anon = client();
    const r1 = await anon.call("POST", "/auth/forgot", { email: "owner@test.local" });
    const r2 = await anon.call("POST", "/auth/forgot", { email: "nobody@test.local" });
    expect(r1.data).toEqual(r2.data);
    expect(r1.data.emailEnabled).toBe(false);
    const { user } = await userClient("SELLER", { entities: [entityId] });
    const link = await owner.call("POST", `/users/${user.id}/reset-link`);
    expect(link.data.link).toMatch(/reset-password\?token=/);
    const token = new URL(link.data.link).searchParams.get("token")!;
    expect((await anon.call("POST", "/auth/reset", { token, newPassword: "short" })).status).toBe(400);
    expect((await anon.call("POST", "/auth/reset", { token, newPassword: "Новый-Пароль-2026" })).status).toBe(200);
    expect((await anon.call("POST", "/auth/reset", { token, newPassword: "Новый-Пароль-2027" })).status).toBe(400);
    const login = await client().call("POST", "/auth/login", { email: user.email, password: "Новый-Пароль-2026" });
    expect(login.status).toBe(200);
  });

  it("резервный код входа одноразовый; собственник сбрасывает 2FA бухгалтера", async () => {
    const { c, user } = await userClient("ACCOUNTANT", { entities: [entityId] });
    const setup = await c.call("POST", "/auth/2fa/setup", { password: PASSWORD });
    await c.call("POST", "/auth/2fa/enable", { code: totpCode(setup.data.secret), password: PASSWORD });
    const codes = await c.call("POST", "/auth/2fa/backup-codes", { password: PASSWORD });
    expect(codes.data.codes).toHaveLength(10);
    const c2 = client();
    await c2.call("POST", "/auth/login", { email: user.email, password: PASSWORD });
    expect((await c2.call("GET", "/auth/me")).status).toBe(401);
    expect((await c2.call("POST", "/auth/2fa/backup", { code: codes.data.codes[0] })).data.left).toBe(9);
    expect((await c2.call("GET", "/auth/me")).status).toBe(200);
    const c3 = client();
    await c3.call("POST", "/auth/login", { email: user.email, password: PASSWORD });
    expect((await c3.call("POST", "/auth/2fa/backup", { code: codes.data.codes[0] })).status).toBe(401);
    const { c: admin } = await userClient("ADMIN");
    expect((await admin.call("POST", `/users/${user.id}/reset-2fa`)).status).toBe(403);
    expect((await owner.call("POST", `/users/${user.id}/reset-2fa`)).status).toBe(200);
    const u = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(u.totpEnabled).toBe(false);
    expect(await db.backupCode.count({ where: { userId: user.id } })).toBe(0);
    const ownerUser = await db.user.findUniqueOrThrow({ where: { email: "owner@test.local" } });
    expect((await admin.call("POST", `/users/${ownerUser.id}/reset-2fa`)).status).toBe(403);
  });

  it("частые попытки входа ограничиваются (429)", async () => {
    process.env.RATE_LIMIT = "on";
    resetRateLimits();
    try {
      const anon = client();
      let last = 0;
      for (let i = 0; i < 12; i++) last = (await anon.call("POST", "/auth/login", { email: `nobody${i}@test.local`, password: "x" }, { "x-forwarded-for": "203.0.113.9" })).status;
      expect(last).toBe(429);
    } finally {
      process.env.RATE_LIMIT = "off";
      resetRateLimits();
    }
  });
});

describe("интеграции и AI: честные статусы", () => {
  it("без ключей — «не подключено», проверка не выполняется", async () => {
    const st = await owner.call("GET", "/integrations");
    const sberbank = st.data.find((i: { key: string }) => i.key === "sberbank");
    expect(sberbank.status).toBe("NOT_CONFIGURED");
    expect((await owner.call("POST", "/integrations/sberbank/check")).status).toBe(400);
    const { c } = await userClient("SELLER", { entities: [entityId] });
    expect((await c.call("GET", "/integrations")).status).toBe(403);
  });

  it("AI без провайдера отвечает локальным расчётом с источником и периодом", async () => {
    const st = await owner.call("GET", "/ai/status");
    expect(st.data.mode).toBe("local");
    const a = await owner.call("POST", "/ai/ask", { question: "Какие продажи за неделю?" });
    expect(a.status).toBe(200);
    expect(a.data.usedModel).toBe(false);
    expect(a.data.insights[0].source).toContain("Продажи");
    expect(a.data.insights[0].period).toBeTruthy();
    const { c } = await userClient("SELLER", { entities: [entityId] });
    expect((await c.call("POST", "/ai/ask", { question: "прибыль" })).status).toBe(403);
    expect((await c.call("GET", "/ai/summary")).status).toBe(403);
    const sum = await owner.call("GET", "/ai/summary");
    expect(sum.status).toBe(200);
    expect(sum.data.usedModel).toBe(false);
    expect(Array.isArray(sum.data.revenueForecast)).toBe(true);
    expect(sum.data.text).toMatch(/Сводка дня/);
  });

  it("чек-лист первого запуска вычисляется из данных", async () => {
    const r = await owner.call("GET", "/onboarding");
    expect(r.data.steps.find((s: { key: string }) => s.key === "warehouses").done).toBe(true);
    expect(r.data.total).toBeGreaterThan(0);
  });
});

describe("QA11-BUG-3: «Порядок на кассе» необязателен", () => {
  it("пустой posSort ставит товар в конец своей категории; при правке пустое значение не сбрасывает порядок", async () => {
    const { c: tech } = await userClient("TECHNOLOGIST");
    const cat = await owner.call("POST", "/product-categories", { name: `QA11-3 ${RUN}` });
    expect(cat.status).toBe(201);
    const first = await tech.call("POST", "/products", { name: `Первый ${RUN}`, categoryId: cat.data.id, priceKop: 10_000, posSort: 30 });
    expect(first.status).toBe(201);
    const empty = await tech.call("POST", "/products", { name: `Пшеничный ${RUN}`, categoryId: cat.data.id, priceKop: 12_000, posSort: null });
    expect(empty.status).toBe(201);
    expect(empty.data.posSort).toBe(40);
    const omitted = await tech.call("POST", "/products", { name: `Без поля ${RUN}`, categoryId: cat.data.id, priceKop: 12_000 });
    expect(omitted.status).toBe(201);
    expect(omitted.data.posSort).toBe(50);
    const edited = await tech.call("PATCH", `/products/${empty.data.id}`, { posSort: null, priceKop: 13_000 });
    expect(edited.status).toBe(200);
    expect(edited.data.posSort).toBe(40);
  });
});
