/** One-time clean start: a single owner and reference categories. Run only on an explicitly identified fresh database. */
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { hashPassword, passwordProblems } from "../src/server/auth/password";
import { PrismaClient, type CategoryGroup, type TxKind } from "../src/generated/prisma/client";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("Missing database connection");
const target = new URL(connectionString);
const expected = process.env.BOOTSTRAP_EXPECTED_DATABASE;
if (!expected || expected !== target.host + target.pathname) throw new Error("Destination mismatch: confirm the new host and database name");
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

const OPENING_CATEGORIES = [
  ["business_purchase", "Покупка готового бизнеса"],
  ["production_equipment", "Производственное оборудование"],
  ["pos_equipment", "Кассовое оборудование"],
  ["refrigerators", "Холодильники"],
  ["showcases", "Витрины"],
  ["furniture", "Мебель"],
  ["renovation", "Ремонт"],
  ["signage", "Вывеска"],
  ["llc_registration", "Регистрация ООО"],
  ["legal_services", "Юридические услуги"],
  ["first_purchase", "Первый закуп"],
  ["uniform", "Униформа"],
  ["marketing", "Маркетинг"],
  ["working_capital", "Оборотный капитал"],
  ["contingency", "Непредвиденные расходы"],
] as const;

const FINANCE_CATEGORIES: [string, TxKind, CategoryGroup][] = [
  ["Продажи в магазине", "INCOME", "REVENUE"],
  ["Выручка кассы", "INCOME", "REVENUE"],
  ["Интернет-продажи и доставка", "INCOME", "REVENUE"],
  ["Прочие поступления", "INCOME", "OTHER_INCOME"],
  ["Вклады участников", "INCOME", "FINANCING_IN"],
  ["Займы полученные", "INCOME", "FINANCING_IN"],
  ["Сырьё и ингредиенты", "EXPENSE", "COGS"],
  ["Товары для перепродажи", "EXPENSE", "COGS"],
  ["Упаковка", "EXPENSE", "COGS"],
  ["Аренда", "EXPENSE", "OPEX"],
  ["Коммунальные платежи", "EXPENSE", "OPEX"],
  ["Маркетинг и реклама", "EXPENSE", "OPEX"],
  ["Связь и программное обеспечение", "EXPENSE", "OPEX"],
  ["Банковские комиссии и эквайринг", "EXPENSE", "OPEX"],
  ["Ремонт и обслуживание", "EXPENSE", "OPEX"],
  ["Доставка и логистика", "EXPENSE", "OPEX"],
  ["Заработная плата", "EXPENSE", "PAYROLL"],
  ["Страховые взносы", "EXPENSE", "PAYROLL"],
  ["Налоги", "EXPENSE", "TAX"],
  ["Списания", "EXPENSE", "OTHER_EXPENSE"],
  ["Прочие расходы", "EXPENSE", "OTHER_EXPENSE"],
  ["Вложения в открытие точки", "EXPENSE", "CAPEX"],
  ["Оборудование", "EXPENSE", "CAPEX"],
  ["Возврат займов", "EXPENSE", "FINANCING_OUT"],
  ["Выплаты участникам", "EXPENSE", "FINANCING_OUT"],
];

/** Категории ассортимента из ТЗ §10 (справочник, без товаров и цен). */
const PRODUCT_CATEGORIES = [
  "Ремесленный хлеб", "Выпечка", "Пироги", "Киши", "Кулинария", "Сэндвичи", "Кондитерские изделия",
  "Сыры", "Молочная продукция", "Рыба", "Мясная гастрономия", "Напитки", "Подарочные наборы",
];

async function main() {
  const email = process.env.BOOTSTRAP_OWNER_EMAIL?.trim().toLowerCase();
  const name = process.env.BOOTSTRAP_OWNER_NAME?.trim() || "Собственник";
  const password = process.env.BOOTSTRAP_OWNER_PASSWORD ?? "";
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Invalid owner email");
  if (password.length < 14 || Buffer.byteLength(password, "utf8") > 72 || passwordProblems(password)) throw new Error("Choose a strong owner password (at least 14 characters, no more than 72 bytes, letters and digits)");
  delete process.env.BOOTSTRAP_OWNER_PASSWORD;
  const passwordHash = await hashPassword(password);
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(483692002)`;
    const [existing, outlets, products, orders, financial, projects, entities, receipts, stock] = await Promise.all([
      tx.user.count(), tx.outlet.count(), tx.product.count(), tx.order.count(), tx.transaction.count(), tx.openingProject.count(), tx.legalEntity.count(), tx.posReceipt.count(), tx.warehouse.count(),
    ]);
    if ([existing, outlets, products, orders, financial, projects, entities, receipts, stock].some(Boolean)) throw new Error("Not a clean database; nothing was changed");
    await tx.user.create({ data: { email, name, passwordHash, role: "OWNER" } });
    for (const [i, [code, name]] of OPENING_CATEGORIES.entries()) {
      await tx.openingCategory.upsert({ where: { code }, update: { name, sortOrder: i }, create: { code, name, sortOrder: i, isSystem: true } });
    }
    for (const [name, kind, group] of FINANCE_CATEGORIES) {
      await tx.financeCategory.upsert({ where: { name_kind: { name, kind } }, update: {}, create: { name, kind, group, isSystem: true } });
    }

    for (const [i, name] of PRODUCT_CATEGORIES.entries()) {
      await tx.productCategory.upsert({ where: { name }, update: {}, create: { name, sortOrder: i } });
    }
  });
  console.log("Created one OWNER and reference categories; no business or demo data copied.");
}
main().catch((e) => { console.error(e instanceof Error ? e.message.split("\n")[0] : "Clean start failed"); process.exitCode = 1; }).finally(() => db.$disconnect());
