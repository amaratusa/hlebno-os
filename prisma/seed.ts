/**
 * Начальные данные ХЛЕБНО OS. Идемпотентно: повторный запуск ничего не дублирует.
 * Создаются только справочники, администратор из переменных окружения и стартовый проект
 * открытия из ТЗ. Никаких вымышленных людей, сумм и операций.
 */
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import bcrypt from "bcryptjs";
import { PrismaClient, type CategoryGroup, type Role, type TxKind } from "../src/generated/prisma/client";

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });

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

const START_CHECKLIST: [string, string][] = [
  ["Юридическое", "Зарегистрировать ООО"],
  ["Юридическое", "Определить участников ООО и доли"],
  ["Юридическое", "Юридическая проверка покупаемого бизнеса"],
  ["Юридическое", "Согласовать договор купли-продажи бизнеса"],
  ["Финансы", "Открыть расчётный счёт"],
  ["Финансы", "Подключить эквайринг"],
  ["Операционное", "Выбрать кассовую систему (iiko или Saby)"],
  ["Операционное", "Уточнить адрес и часы работы магазина"],
];

async function main() {
  for (const [i, [code, name]] of OPENING_CATEGORIES.entries()) {
    await db.openingCategory.upsert({ where: { code }, update: { name, sortOrder: i }, create: { code, name, sortOrder: i, isSystem: true } });
  }
  for (const [name, kind, group] of FINANCE_CATEGORIES) {
    await db.financeCategory.upsert({ where: { name_kind: { name, kind } }, update: {}, create: { name, kind, group, isSystem: true } });
  }

  for (const [i, name] of PRODUCT_CATEGORIES.entries()) {
    await db.productCategory.upsert({ where: { name }, update: {}, create: { name, sortOrder: i } });
  }

  let entity = await db.legalEntity.findFirst({ orderBy: { createdAt: "asc" } });
  entity ??= await db.legalEntity.create({ data: { name: "ООО (наименование уточняется)", legalForm: "ООО", status: "PLANNED" } });

  let outlet = await db.outlet.findFirst({ where: { legalEntityId: entity.id } });
  outlet ??= await db.outlet.create({ data: { legalEntityId: entity.id, name: "Пекарня в Санкт-Петербурге", city: "Санкт-Петербург", status: "PLANNED" } });

  const email = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD;
  let adminId: string | null = null;
  if (email && password) {
    if (password.length < 10) throw new Error("SEED_ADMIN_PASSWORD должен быть не короче 10 символов");
    const role = (process.env.SEED_ADMIN_ROLE ?? "OWNER") as Role;
    const existing = await db.user.findUnique({ where: { email } });
    if (existing) {
      adminId = existing.id;
      console.log(`Пользователь ${email} уже существует — пароль не меняется.`);
    } else {
      const u = await db.user.create({
        data: { email, name: process.env.SEED_ADMIN_NAME || "Администратор", role, passwordHash: await bcrypt.hash(password, 12), memberships: { create: { legalEntityId: entity.id } } },
      });
      adminId = u.id;
      console.log(`Создан пользователь ${email} с ролью ${role}.`);
    }
  } else {
    console.warn("SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD не заданы — первый пользователь не создан.");
  }

  const projectName = "Открытие пекарни в Санкт-Петербурге";
  let project = await db.openingProject.findFirst({ where: { name: projectName } });
  if (!project) {
    project = await db.openingProject.create({
      data: {
        legalEntityId: entity.id,
        outletId: outlet.id,
        name: projectName,
        city: "Санкт-Петербург",
        status: "DRAFT",
        description:
          "Стартовый проект. Рассматривается покупка готового бизнеса. Компания будет зарегистрирована как ООО. Открытие — после Нового года. Адрес, сроки и смета уточняются.",
        createdById: adminId,
      },
    });
    const cat = await db.openingCategory.findUniqueOrThrow({ where: { code: "business_purchase" } });
    await db.budgetItem.create({
      data: {
        projectId: project.id,
        categoryId: cat.id,
        name: "Покупка готового бизнеса",
        plannedKop: BigInt(3_000_000 * 100),
        status: "PLANNED",
        fundingSource: "UNDEFINED",
        comment: "Предварительная сумма из исходного контекста. Условия сделки не подтверждены, оплата не проводилась.",
      },
    });
    for (const [i, [checklist, title]] of START_CHECKLIST.entries()) {
      await db.projectTask.create({ data: { projectId: project.id, checklist, title, sortOrder: i + 1 } });
    }
    console.log(`Создан проект «${projectName}».`);
  }
}

main()
  .then(() => db.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await db.$disconnect();
    process.exit(1);
  });
