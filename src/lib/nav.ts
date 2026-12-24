import type { Permission } from "@/server/auth/permissions";

export type ModuleStatus = "active" | "planned";

export interface NavModule {
  slug: string;
  title: string;
  href: string;
  icon: string;
  status: ModuleStatus;
  permission?: Permission;
  /** Альтернативные разрешения: модуль виден, если есть любое из них. */
  anyOf?: Permission[];
  /** Версия дорожной карты, в которой модуль появится. */
  release?: string;
  scope?: string;
  needs?: string;
  group: "main" | "operations" | "commerce" | "people" | "system";
  hotkey?: string;
}

/** Все модули из ТЗ §4. */
export const MODULES: NavModule[] = [
  { slug: "dashboard", title: "Главная", href: "/", icon: "LayoutDashboard", status: "active", permission: "dashboard.view", group: "main", hotkey: "g h" },
  { slug: "opening", title: "Открытие бизнеса", href: "/opening", icon: "Store", status: "active", permission: "opening.view", group: "main", hotkey: "g o" },
  { slug: "finance", title: "Финансы", href: "/finance", icon: "Wallet", status: "active", permission: "finance.view", anyOf: ["finance.request"], group: "main", hotkey: "g f" },
  { slug: "investments", title: "Инвестиции", href: "/investments", icon: "Landmark", status: "active", permission: "investments.view", group: "main", hotkey: "g i" },
  { slug: "messenger", title: "Мессенджер", href: "/messenger", icon: "MessagesSquare", status: "active", permission: "messenger.use", group: "main", hotkey: "g m" },
  { slug: "tasks", title: "Задачи", href: "/tasks", icon: "ListTodo", status: "active", permission: "tasks.view", group: "main", hotkey: "g t" },
  { slug: "earnings", title: "Мой заработок", href: "/earnings", icon: "BadgeRussianRuble", status: "active", permission: "earnings.own", group: "main", hotkey: "g z" },
  { slug: "production", title: "Производство", href: "/production", icon: "Factory", status: "active", permission: "production.view", group: "operations", hotkey: "g p" },
  { slug: "kds", title: "Кухня (KDS)", href: "/kds", icon: "ChefHat", status: "active", permission: "orders.view", anyOf: ["production.view"], group: "operations" },
  { slug: "recipes", title: "Технологические карты", href: "/recipes", icon: "ScrollText", status: "active", permission: "recipes.view", group: "operations" },
  { slug: "warehouse", title: "Склад", href: "/warehouse", icon: "Warehouse", status: "active", permission: "warehouse.view", anyOf: ["purchasing.view", "warehouse.writeoff"], group: "operations", hotkey: "g w" },
  { slug: "purchasing", title: "Закупки", href: "/purchasing", icon: "ClipboardList", status: "active", permission: "purchasing.view", group: "operations" },
  { slug: "suppliers", title: "Поставщики", href: "/suppliers", icon: "Truck", status: "active", permission: "suppliers.view", group: "operations", hotkey: "g s" },
  { slug: "edo", title: "ЭДО", href: "/edo", icon: "FileSignature", status: "active", permission: "edo.view", group: "operations" },
  { slug: "haccp", title: "ХАССП и чек-листы", href: "/haccp", icon: "Thermometer", status: "active", permission: "production.view", anyOf: ["warehouse.view", "orders.view"], group: "operations" },
  { slug: "compliance", title: "Маркировка и ВСД", href: "/compliance", icon: "ShieldCheck", status: "active", permission: "warehouse.view", anyOf: ["purchasing.view", "edo.view"], group: "operations" },
  { slug: "pos", title: "Касса", href: "/pos", icon: "Calculator", status: "active", permission: "pos.use", group: "commerce", hotkey: "g k" },
  { slug: "sales", title: "Продажи", href: "/sales", icon: "ShoppingBag", status: "active", permission: "sales.view", group: "commerce" },
  { slug: "assortment", title: "Ассортимент", href: "/assortment", icon: "Croissant", status: "active", permission: "assortment.view", group: "commerce", hotkey: "g a" },
  { slug: "orders", title: "Заказы", href: "/orders", icon: "Receipt", status: "active", permission: "orders.view", group: "commerce" },
  { slug: "delivery", title: "Доставка", href: "/delivery", icon: "Bike", status: "active", permission: "delivery.view", anyOf: ["delivery.own"], group: "commerce" },
  { slug: "customers", title: "Клиенты", href: "/customers", icon: "Users", status: "active", permission: "customers.view", group: "commerce" },
  { slug: "support", title: "Поддержка", href: "/support", icon: "Headphones", status: "active", permission: "orders.view", anyOf: ["customers.view"], group: "commerce" },
  { slug: "marketing", title: "Маркетинг", href: "/marketing", icon: "Megaphone", status: "active", permission: "marketing.view", group: "commerce" },
  { slug: "broadcasts", title: "Рассылки", href: "/marketing/broadcasts", icon: "Send", status: "active", permission: "marketing.view", group: "commerce" },
  { slug: "staff", title: "Сотрудники", href: "/staff", icon: "IdCard", status: "active", permission: "staff.view", group: "people" },
  { slug: "motivation", title: "Мотивация", href: "/motivation", icon: "Trophy", status: "active", permission: "earnings.manage", group: "people" },
  { slug: "documents", title: "Документы", href: "/documents", icon: "FileText", status: "active", permission: "documents.view", group: "people" },
  { slug: "intelligence", title: "ладно. Intelligence", href: "/intelligence", icon: "BrainCircuit", status: "active", permission: "analytics.view", anyOf: ["production.view", "ai.use"], group: "system" },
  { slug: "analytics", title: "Аналитика", href: "/analytics", icon: "ChartNoAxesCombined", status: "active", permission: "analytics.view", group: "system" },
  { slug: "ai", title: "AI-ассистент", href: "/ai", icon: "Sparkles", status: "active", permission: "ai.use", group: "system" },
  { slug: "integrations", title: "Интеграции", href: "/integrations", icon: "Plug", status: "active", permission: "integrations.manage", group: "system" },
  { slug: "settings", title: "Настройки", href: "/settings", icon: "Settings", status: "active", group: "system", hotkey: "g ," },
  { slug: "audit", title: "Журнал действий", href: "/audit", icon: "History", status: "active", permission: "audit.view", group: "system" },
];

export const GROUP_LABELS: Record<NavModule["group"], string> = {
  main: "Управление",
  operations: "Производство и склад",
  commerce: "Продажи и клиенты",
  people: "Команда",
  system: "Система",
};

/** Доступен ли модуль при данном наборе разрешений. */
export function moduleAllowed(m: NavModule, perms: Set<string>): boolean {
  if (!m.permission) return true;
  return perms.has(m.permission) || (m.anyOf ?? []).some((p) => perms.has(p));
}
