/**
 * Демо-данные для показа системы (публичный демо-стенд): ассортимент, склад, продажи за 30 дней,
 * деньги, поставщики, заказы и задачи. Все цифры вымышленные.
 *
 *   npx tsx prisma/demo-data.ts
 *
 * Запускайте ТОЛЬКО на отдельной демо-базе: скрипт откажется работать без DEMO_DATA=1.
 * Повторный запуск ничего не дублирует.
 */
import "dotenv/config";
import { db } from "../src/server/db";
import { todayMsk } from "../src/lib/dates";

const rub = (n: number) => BigInt(Math.round(n * 100));
let seed = 42;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
const day = (offset: number) => { const d = new Date(`${todayMsk()}T00:00:00.000Z`); d.setUTCDate(d.getUTCDate() - offset); return d; };
const at = (offset: number, h: number, m: number) => new Date(day(offset).getTime() + (h - 3) * 3_600_000 + m * 60_000);

const PRODUCTS: [string, string, string, number, number, number][] = [
  // sku, name, category, price ₽, cost ₽, weight g
  ["DEMO-001", "Ржаной на закваске", "Ремесленный хлеб", 290, 96, 700],
  ["DEMO-002", "Пшеничный багет", "Ремесленный хлеб", 160, 48, 250],
  ["DEMO-003", "Чиабатта с оливками", "Ремесленный хлеб", 230, 74, 350],
  ["DEMO-004", "Круассан классический", "Выпечка", 180, 62, 80],
  ["DEMO-005", "Круассан миндальный", "Выпечка", 240, 88, 110],
  ["DEMO-006", "Синнабон с корицей", "Выпечка", 210, 64, 140],
  ["DEMO-007", "Пирог с капустой", "Пироги", 190, 58, 200],
  ["DEMO-008", "Киш с лососем и шпинатом", "Киши", 390, 150, 180],
  ["DEMO-009", "Сэндвич с ростбифом", "Сэндвичи", 420, 170, 230],
  ["DEMO-010", "Эклер ванильный", "Кондитерские изделия", 170, 55, 70],
  ["DEMO-011", "Капучино 300 мл", "Напитки", 220, 45, 300],
  ["DEMO-012", "Морс клюквенный", "Напитки", 150, 30, 330],
];

async function main() {
  if (process.env.DEMO_DATA !== "1") throw new Error("Только для демо-базы: запустите с DEMO_DATA=1");
  if (await db.product.findFirst({ where: { OR: [{ sku: "DEMO-001" }, { prevSku: "DEMO-001" }] } })) return console.log("Демо-данные уже есть.");
  const owner = await db.user.findFirst({ where: { role: "OWNER" }, orderBy: { createdAt: "asc" } });
  const entity = await db.legalEntity.findFirstOrThrow({ orderBy: { createdAt: "asc" } });
  const outlet = await db.outlet.findFirstOrThrow({ where: { legalEntityId: entity.id } });
  await db.legalEntity.update({ where: { id: entity.id }, data: { name: "ООО «Хлебно» (демо)" } });
  await db.outlet.update({ where: { id: outlet.id }, data: { name: "Хлебно на Петроградской (демо)", status: "OPEN" } });

  // Поставщики
  const mill = await db.supplier.create({ data: { name: "Мельница «Северная» (демо)", phone: "+7 812 000-00-01", assortment: "Мука пшеничная, ржаная, цельнозерновая", paymentTerms: "Отсрочка 14 дней", deliverySchedule: "Пн, Чт до 11:00", minOrderKop: rub(15000), status: "ACTIVE" } });
  const dairy = await db.supplier.create({ data: { name: "Ферма «Луговая» (демо)", phone: "+7 812 000-00-02", assortment: "Масло 82%, сливки, молоко", paymentTerms: "Предоплата", deliverySchedule: "Ежедневно", status: "ACTIVE" } });
  await db.supplier.create({ data: { name: "Упаковка-Сервис (демо)", assortment: "Крафт-пакеты, коробки для тортов", status: "PROSPECT" } });

  // Ассортимент
  const cats = Object.fromEntries((await db.productCategory.findMany()).map((c) => [c.name, c.id]));
  const products: Awaited<ReturnType<typeof db.product.create>>[] = [];
  for (const [sku, name, cat, price, cost, w] of PRODUCTS) {
    products.push(await db.product.create({ data: { sku, name, categoryId: cats[cat], priceKop: rub(price), manualCostKop: rub(cost), weightGrams: w, unit: "шт", shelfLifeHours: cat === "Напитки" ? 4 : 36, isActive: true, showOnSite: true, supplierId: null } }));
  }

  // Склад
  const wh = await db.warehouse.create({ data: { legalEntityId: entity.id, outletId: outlet.id, name: "Склад пекарни" } });
  const raw: [string, string, number, number, string][] = [
    ["Мука пшеничная в/с", "кг", 52, 400, mill.id], ["Мука ржаная обдирная", "кг", 48, 150, mill.id],
    ["Масло сливочное 82%", "кг", 890, 30, dairy.id], ["Сливки 33%", "л", 420, 15, dairy.id],
    ["Дрожжи прессованные", "кг", 260, 5, mill.id], ["Сахар", "кг", 75, 40, mill.id],
  ];
  for (const [name, unit, cost, qty, sup] of raw) {
    const item = await db.stockItem.create({ data: { name, unit, kind: "RAW", costKop: rub(cost), minQtyMilli: Math.round(qty * 0.3 * 1000), supplierId: sup } });
    await db.stockMovement.create({ data: { legalEntityId: entity.id, warehouseId: wh.id, itemId: item.id, type: "RECEIPT", qtyMilli: qty * 1000, unitCostKop: rub(cost), date: day(10), reason: "Поставка (демо)", createdById: owner?.id } });
    await db.stockMovement.create({ data: { legalEntityId: entity.id, warehouseId: wh.id, itemId: item.id, type: "ISSUE", qtyMilli: Math.round(qty * (name.startsWith("Сливки") ? 0.8 : 0.55) * 1000), date: day(2), reason: "Расход на производство (демо)", createdById: owner?.id } });
  }

  // Продажи за 30 дней
  let dayTotals: number[] = [];
  for (let d = 30; d >= 0; d--) {
    let total = 0;
    const checks = 25 + Math.floor(rnd() * 20) + (d % 7 < 2 ? 12 : 0);
    for (let i = 0; i < checks; i++) {
      const lines = Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => pick(products));
      const sum = lines.reduce((s, p) => s + Number(p.priceKop), 0);
      total += sum;
      await db.sale.create({ data: { legalEntityId: entity.id, outletId: outlet.id, receiptNo: `D${30 - d}-${i + 1}`, soldAt: at(d, 8 + Math.floor(rnd() * 12), Math.floor(rnd() * 60)), totalKop: BigInt(sum), paymentMethod: rnd() < 0.8 ? "CARD" : "CASH", source: "MANUAL", lines: { create: lines.map((p) => ({ productId: p.id, name: p.name, qtyMilli: 1000, amountKop: p.priceKop!, costKop: p.manualCostKop })) } } });
    }
    dayTotals.push(total);
  }

  // Деньги
  const bank = await db.account.create({ data: { legalEntityId: entity.id, name: "Расчётный счёт (демо)", type: "BANK", bankName: "Банк (демо)", openingBalanceKop: rub(850000), openingDate: day(31) } });
  const cash = await db.account.create({ data: { legalEntityId: entity.id, outletId: outlet.id, name: "Касса точки", type: "CASH", openingBalanceKop: rub(15000), openingDate: day(31) } });
  const fc = Object.fromEntries((await db.financeCategory.findMany()).map((c) => [c.name, c.id]));
  const tx = (o: { acc: string; cat: string; kind: "INCOME" | "EXPENSE"; amount: number; d: number; desc: string; status?: "COMPLETED" | "PLANNED" | "PENDING_APPROVAL"; cp?: string; sup?: string }) =>
    db.transaction.create({ data: { legalEntityId: entity.id, accountId: o.acc, outletId: outlet.id, categoryId: fc[o.cat], kind: o.kind, status: o.status ?? "COMPLETED", amountKop: rub(o.amount), date: day(o.d), description: o.desc, counterparty: o.cp, supplierId: o.sup, createdById: owner?.id } });
  dayTotals = dayTotals.reverse();
  for (let d = 0; d <= 30; d++) {
    const t = dayTotals[d] / 100;
    await tx({ acc: bank.id, cat: "Продажи в магазине", kind: "INCOME", amount: Math.round(t * 0.8), d, desc: "Эквайринг за день (демо)" });
    await tx({ acc: cash.id, cat: "Продажи в магазине", kind: "INCOME", amount: Math.round(t * 0.2), d, desc: "Наличная выручка (демо)" });
  }
  await tx({ acc: bank.id, cat: "Аренда", kind: "EXPENSE", amount: 180000, d: 26, desc: "Аренда помещения, ноябрь (демо)", cp: "ИП Арендодатель" });
  await tx({ acc: bank.id, cat: "Заработная плата", kind: "EXPENSE", amount: 310000, d: 12, desc: "Зарплата за первую половину месяца (демо)" });
  await tx({ acc: bank.id, cat: "Сырьё и ингредиенты", kind: "EXPENSE", amount: 64000, d: 10, desc: "Мука, поставка (демо)", sup: mill.id, cp: mill.name });
  await tx({ acc: bank.id, cat: "Сырьё и ингредиенты", kind: "EXPENSE", amount: 41500, d: 4, desc: "Масло и сливки (демо)", sup: dairy.id, cp: dairy.name });
  await tx({ acc: bank.id, cat: "Коммунальные платежи", kind: "EXPENSE", amount: 27800, d: 8, desc: "Электричество и вода (демо)" });
  await tx({ acc: bank.id, cat: "Маркетинг и реклама", kind: "EXPENSE", amount: 15000, d: 6, desc: "Таргет и листовки (демо)" });
  await tx({ acc: bank.id, cat: "Банковские комиссии и эквайринг", kind: "EXPENSE", amount: 9400, d: 1, desc: "Комиссия эквайринга (демо)" });
  await tx({ acc: bank.id, cat: "Сырьё и ингредиенты", kind: "EXPENSE", amount: 58000, d: -3, desc: "Мука, плановая поставка (демо)", status: "PLANNED", sup: mill.id });
  await tx({ acc: bank.id, cat: "Оборудование", kind: "EXPENSE", amount: 96000, d: 0, desc: "Расстоечный шкаф (демо)", status: "PENDING_APPROVAL" });

  // Клиенты и заказы
  const customers: { id: string }[] = [];
  for (const [name, phone] of [["Екатерина (демо)", "+7 900 000-00-11"], ["Кафе «Утро» (демо)", "+7 900 000-00-12"], ["Дмитрий (демо)", "+7 900 000-00-13"]]) {
    customers.push(await db.customer.create({ data: { name, phone, pdConsent: true, pdConsentAt: new Date() } }));
  }
  const orders: [number, "NEW" | "CONFIRMED" | "IN_PRODUCTION" | "READY" | "DONE", "SITE" | "PHONE" | "MESSENGER", number, number][] = [
    [0, "NEW", "SITE", 3, 2], [1, "CONFIRMED", "PHONE", 0, 12], [2, "IN_PRODUCTION", "MESSENGER", 8, 4], [0, "READY", "SITE", 4, 6], [1, "DONE", "PHONE", 1, 20],
  ];
  for (const [ci, status, source, pi, qty] of orders) {
    const p = products[pi];
    const amount = Number(p.priceKop) * qty;
    await db.order.create({ data: { legalEntityId: entity.id, outletId: outlet.id, customerId: customers[ci].id, status, source, paymentStatus: status === "DONE" ? "PAID" : "UNPAID", dueAt: at(status === "DONE" ? 1 : -1, 10, 0), totalKop: BigInt(amount), comment: "Демо-заказ", createdById: owner?.id, lines: { create: [{ productId: p.id, name: p.name, qtyMilli: qty * 1000, priceKop: p.priceKop!, amountKop: BigInt(amount) }] } } });
  }

  // Задачи
  const people = Object.fromEntries((await db.user.findMany({ where: { email: { endsWith: "@demo.hlebno.local" } } })).map((u) => [u.email.split("@")[0], u.id]));
  const tasks: [string, string | undefined, "TODO" | "IN_PROGRESS" | "DONE", "LOW" | "NORMAL" | "HIGH", number][] = [
    ["Принять поставку муки и проверить сроки", people.ilya, "IN_PROGRESS", "HIGH", 0],
    ["Обновить ценники на витрине", people.anna, "TODO", "NORMAL", 0],
    ["Отчёт по списаниям за ноябрь", people.marina, "TODO", "HIGH", -2],
    ["Проработать техкарту зимнего кулича", people.olga, "IN_PROGRESS", "NORMAL", -7],
    ["Генеральная уборка цеха", people.ilya, "DONE", "NORMAL", 2],
    ["Согласовать новогоднее меню", undefined, "TODO", "HIGH", -10],
  ];
  for (const [title, assigneeId, status, priority, d] of tasks) {
    await db.workTask.create({ data: { title, assigneeId, status, priority, dueDate: day(d), outletId: outlet.id, createdById: owner?.id, completedAt: status === "DONE" ? day(d) : null } });
  }
  console.log("Демо-данные созданы: 12 товаров, склад, продажи за 30 дней, деньги, заказы, задачи.");
}

main()
  .then(() => db.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await db.$disconnect();
    process.exit(1);
  });
