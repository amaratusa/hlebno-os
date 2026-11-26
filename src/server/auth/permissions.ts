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
  "recipes.view": "Технологические карты (в разработке)",
  "users.manage": "Пользователи и роли",
  "settings.manage": "Настройки компании, точек, счетов",
  "audit.view": "Журнал действий",
} as const;

export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

const FINANCE_FULL: Permission[] = ["finance.view", "finance.request", "finance.edit", "finance.approve", "finance.import", "finance.export"];

/** Базовые наборы разрешений по ролям. Индивидуальные ALLOW/DENY применяются поверх. */
export const ROLE_PERMISSIONS: Record<RoleCode, Permission[]> = {
  OWNER: ALL_PERMISSIONS,
  CEO: ALL_PERMISSIONS.filter((p) => p !== "users.manage"),
  ADMIN: ["dashboard.view", "users.manage", "settings.manage", "audit.view", "opening.view", "suppliers.view"],
  FINANCE_MANAGER: [
    "dashboard.view", ...FINANCE_FULL, "opening.view", "opening.edit", "opening.payments.confirm",
    "investments.view", "suppliers.view", "suppliers.edit", "audit.view",
  ],
  ACCOUNTANT: [
    "dashboard.view", "finance.view", "finance.request", "finance.edit", "finance.import", "finance.export",
    "opening.view", "investments.view", "suppliers.view",
  ],
  OUTLET_MANAGER: ["dashboard.view", "opening.view", "opening.edit", "finance.request", "suppliers.view", "suppliers.edit"],
  TECHNOLOGIST: ["dashboard.view", "suppliers.view", "recipes.view"],
  BAKER: ["dashboard.view"],
  STOREKEEPER: ["dashboard.view", "suppliers.view"],
  SELLER: ["dashboard.view"],
  COURIER: ["dashboard.view"],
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
  return set;
}

export function isPermission(p: string): p is Permission {
  return p in PERMISSIONS;
}
