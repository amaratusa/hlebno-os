import type { RoleCode } from "@/lib/labels";

/** Каталог разрешений. Проверяются на сервере в каждом сервисе (ТЗ §16). */
export const PERMISSIONS = {
  "dashboard.view": "Главная панель",
  "opening.view": "Открытие бизнеса: просмотр",
  "opening.edit": "Открытие бизнеса: редактирование сметы, задач, документов",
  "opening.payments.confirm": "Открытие бизнеса: подтверждение оплат",
  "finance.view": "Финансы: просмотр",
  "finance.request": "Финансы: заявки на расход (на согласование)",
  "finance.edit": "Финансы: ввод и редактирование операций",
  "finance.approve": "Финансы: согласование расходов",
  "finance.import": "Финансы: импорт выписок",
  "finance.export": "Финансы: экспорт",
  "investments.view": "Инвестиции: просмотр",
  "investments.edit": "Инвестиции: редактирование",
  "suppliers.view": "Поставщики: просмотр",
  "suppliers.edit": "Поставщики: редактирование",
  "recipes.view": "Технологические карты: просмотр рецептур и себестоимости",
  "recipes.edit": "Технологические карты: редактирование",
  "assortment.view": "Ассортимент: просмотр",
  "assortment.edit": "Ассортимент: редактирование карточек и цен",
  "production.view": "Производство: план и задания",
  "production.edit": "Производство: планирование и учёт выпуска",
  "warehouse.view": "Склад: остатки и движения",
  "warehouse.edit": "Склад: приход, расход, перемещения, инвентаризация",
  "warehouse.writeoff": "Склад: создание актов списания",
  "warehouse.writeoff.approve": "Склад: проведение и отмена актов списания",
  "purchasing.view": "Закупки: заявки поставщикам",
  "purchasing.edit": "Закупки: создание заявок и приёмка",
  "purchasing.approve": "Закупки: подтверждение и отправка заявок",
  "edo.view": "ЭДО: входящие документы (УПД)",
  "edo.edit": "ЭДО: сопоставление позиций, приёмка по УПД, получение новых документов",
  "edo.sign": "ЭДО: подписание, отклонение и запрос уточнения по УПД",
  "sales.view": "Продажи: просмотр и аналитика",
  "sales.edit": "Продажи: ввод и импорт",
  "orders.view": "Заказы: просмотр",
  "orders.edit": "Заказы: создание и смена статусов",
  "delivery.view": "Доставка: все доставки",
  "delivery.own": "Доставка: только свои (курьер)",
  "delivery.edit": "Доставка: назначение курьеров, зоны",
  "customers.view": "Клиенты: просмотр (персональные данные)",
  "customers.edit": "Клиенты: редактирование",
  "marketing.view": "Маркетинг: просмотр",
  "marketing.edit": "Маркетинг: кампании и промокоды",
  "staff.view": "Сотрудники: карточки и графики",
  "staff.edit": "Сотрудники: редактирование и графики смен",
  "staff.pay": "Сотрудники: ставки и начисления",
  "documents.view": "Документы: просмотр",
  "documents.edit": "Документы: редактирование",
  "tasks.view": "Задачи: просмотр и смена статуса своих",
  "tasks.edit": "Задачи: создание, назначение и редактирование всех",
  "analytics.view": "Аналитика сети",
  "ai.use": "AI-ассистент",
  "integrations.manage": "Интеграции: настройки и синхронизация",
  "users.manage": "Пользователи и роли",
  "settings.manage": "Настройки компании и точек",
  "finance.accounts.manage": "Финансы: настройка счетов",
  "audit.view": "Журнал действий",
  "messenger.use": "Мессенджер: личные сообщения и чаты, в которых состоит сотрудник",
  "messenger.moderate": "Мессенджер: модерация сообщений, управление группами и каналами",
  "pos.use": "Касса: продажи, смена, внесение и изъятие",
  "pos.approve": "Касса: подтверждение возвратов, аннулирования и больших скидок",
  "pos.outletStats": "Касса: общие итоги точки в помощнике продавца (выручка за день и неделю, план дня)",
  "earnings.own": "Мой заработок: свои начисления, норма и цели коуча",
  "earnings.manage": "Мотивация: условия оплаты, нормы, цели коуча, подтверждение бонусов",
  "candidates.view": "Кандидаты: просмотр анкет и статистики по источникам",
  "candidates.edit": "Кандидаты: статусы, заметки, приглашения и отказы",
} as const;

export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

const FINANCE_FULL: Permission[] = ["finance.view", "finance.request", "finance.edit", "finance.import", "finance.export"];

/** Базовые наборы разрешений по ролям. Индивидуальные ALLOW/DENY применяются поверх. */
const TASKS: Permission[] = ["tasks.view", "tasks.edit"];
const CHAT: Permission[] = ["messenger.use"];
/** «Мой заработок» есть у всех сотрудников, кроме собственников (OWNER, CEO). */
const EARN: Permission[] = ["earnings.own"];

export const ROLE_PERMISSIONS: Record<RoleCode, Permission[]> = {
  OWNER: ALL_PERMISSIONS.filter((p) => p !== "earnings.own"),
  CEO: ALL_PERMISSIONS.filter((p) => p !== "users.manage" && p !== "delivery.own" && p !== "earnings.own"),
  ADMIN: [
    "dashboard.view", "users.manage", "settings.manage", "suppliers.view",
    "assortment.view", "staff.view", "staff.edit", ...TASKS, ...CHAT, "messenger.moderate", ...EARN,
  ],
  FINANCE_MANAGER: [
    "dashboard.view", ...FINANCE_FULL, "opening.view", "opening.edit",
    "investments.view", "suppliers.view", "suppliers.edit", "audit.view",
    "finance.approve",
    "sales.view", "analytics.view", "purchasing.view", "purchasing.approve", "warehouse.view", "assortment.view", "edo.view", "edo.edit", "edo.sign",
    "documents.view", "documents.edit", "staff.view", "staff.pay", "marketing.view", "ai.use", ...TASKS, ...CHAT, ...EARN, "earnings.manage",
  ],
  ACCOUNTANT: [
    "dashboard.view", "finance.view", "finance.request", "finance.edit", "finance.import", "finance.export",
    "opening.view", "investments.view", "suppliers.view",
    "sales.view", "purchasing.view", "warehouse.view", "documents.view", "documents.edit", "staff.view", "staff.pay", "edo.view", ...TASKS, ...CHAT, ...EARN,
  ],
  OUTLET_MANAGER: [
    "dashboard.view", "opening.view", "opening.edit", "finance.request", "suppliers.view", "suppliers.edit",
    "sales.view", "sales.edit", "orders.view", "orders.edit", "delivery.view", "delivery.edit", "customers.view", "customers.edit",
    "staff.view", "staff.edit", "candidates.view", "candidates.edit", "warehouse.view", "warehouse.edit", "warehouse.writeoff", "warehouse.writeoff.approve", "purchasing.view", "purchasing.edit", "production.view",
    "edo.view", "edo.edit", "edo.sign", "assortment.view", "documents.view", "analytics.view", "ai.use", "marketing.view", ...TASKS, ...CHAT, "pos.use", "pos.approve", "pos.outletStats", ...EARN, "earnings.manage",
  ],
  TECHNOLOGIST: [
    "dashboard.view", "suppliers.view", "recipes.view", "recipes.edit", "production.view", "production.edit",
    "assortment.view", "assortment.edit", "warehouse.view", "warehouse.writeoff", "purchasing.view", ...TASKS, ...CHAT, ...EARN,
  ],
  // Рядовые роли видят только свои задачи и меняют их статус (tasks.view). Создание и назначение — у руководительских ролей выше.
  BAKER: ["dashboard.view", "production.view", "production.edit", "tasks.view", ...CHAT, ...EARN],
  STOREKEEPER: ["dashboard.view", "suppliers.view", "warehouse.view", "warehouse.edit", "warehouse.writeoff", "purchasing.view", "purchasing.edit", "assortment.view", "production.view", "tasks.view", ...CHAT, ...EARN],
  SELLER: ["dashboard.view", "sales.view", "sales.edit", "orders.view", "orders.edit", "customers.view", "customers.edit", "assortment.view", "warehouse.writeoff", "tasks.view", ...CHAT, "pos.use", ...EARN],
  COURIER: ["dashboard.view", "delivery.own", "tasks.view", ...CHAT, ...EARN],
};

/** Роли, которым показывается требование 2FA (доступ к финансам, инвестициям, пользователям). */
export const PRIVILEGED_ROLES: RoleCode[] = ["OWNER", "CEO", "ADMIN", "FINANCE_MANAGER", "ACCOUNTANT"];

/** Роли, видящие все юрлица без явного членства. */
export const ALL_ENTITIES_ROLES: RoleCode[] = ["OWNER", "CEO", "ADMIN"];

export function resolvePermissions(role: RoleCode, overrides: { permission: string; effect: "ALLOW" | "DENY" }[]): Set<Permission> {
  const set = new Set<Permission>(ROLE_PERMISSIONS[role] ?? []);
  for (const o of overrides) {
    if (!(o.permission in PERMISSIONS)) continue;
    const p = o.permission as Permission;
    if (o.effect === "ALLOW") set.add(p);
    else set.delete(p);
  }
  for (const p of set) if (!roleCanHoldPermission(role, p)) set.delete(p);
  return set;
}

/** These boundaries are not delegable by an individual override. */
export function roleCanHoldPermission(role: RoleCode, p: Permission): boolean {
  if (p === "users.manage" && role !== "OWNER" && role !== "ADMIN") return false;
  if (["finance.accounts.manage", "opening.payments.confirm"].includes(p) && role !== "OWNER" && role !== "CEO") return false;
  // Согласование расходов: собственник, гендиректор и финансовый менеджер (штатно). Индивидуально другим ролям не выдаётся.
  if (p === "finance.approve" && role !== "OWNER" && role !== "CEO" && role !== "FINANCE_MANAGER") return false;
  if (role === "ADMIN") {
    if (/^(finance|investments|opening|analytics|ai|sales|documents|edo|candidates)\./.test(p) ||
        ["audit.view", "staff.pay", "earnings.manage", "pos.outletStats", "integrations.manage"].includes(p)) return false;
  }
  return true;
}

/**
 * Что доступно после входа по PIN на кассовом компьютере: касса и рабочие разделы продавца.
 * Финансы, пользователи, настройки и интеграции — только через вход руководителя по паролю.
 */
export const PIN_SESSION_ALLOWED: Permission[] = [
  "dashboard.view", "pos.use", "pos.approve", "pos.outletStats", "tasks.view", "tasks.edit", "messenger.use",
  "sales.view", "sales.edit", "orders.view", "orders.edit", "customers.view", "customers.edit",
  "assortment.view", "warehouse.view", "warehouse.writeoff", "production.view", "documents.view", "delivery.own", "earnings.own",
];

export function pinSessionPermissions(full: Set<Permission>): Set<Permission> {
  return new Set(PIN_SESSION_ALLOWED.filter((p) => full.has(p)));
}

export function isPermission(p: string): p is Permission {
  return p in PERMISSIONS;
}
