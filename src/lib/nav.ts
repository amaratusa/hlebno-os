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

/** Все модули из ТЗ §4. Модули вне MVP помечены как запланированные — без имитации функций. */
export const MODULES: NavModule[] = [
  { slug: "dashboard", title: "Главная", href: "/", icon: "LayoutDashboard", status: "active", permission: "dashboard.view", group: "main", hotkey: "g h" },
  { slug: "opening", title: "Открытие бизнеса", href: "/opening", icon: "Store", status: "active", permission: "opening.view", group: "main", hotkey: "g o" },
  { slug: "finance", title: "Финансы", href: "/finance", icon: "Wallet", status: "active", permission: "finance.view", anyOf: ["finance.request"], group: "main", hotkey: "g f" },
  { slug: "investments", title: "Инвестиции", href: "/investments", icon: "Landmark", status: "active", permission: "investments.view", group: "main", hotkey: "g i" },
  { slug: "suppliers", title: "Поставщики", href: "/suppliers", icon: "Truck", status: "active", permission: "suppliers.view", group: "main", hotkey: "g s" },
  { slug: "sales", title: "Продажи", href: "/modules/sales", icon: "ShoppingBag", status: "planned", release: "3.0", group: "commerce", scope: "Выручка по точкам, категориям, товарам, часам и дням недели; чеки, средний чек, возвраты, скидки, способы оплаты, маржинальность, ABC/XYZ-анализ.", needs: "Импорт отчётов кассы или API iiko / Saby." },
  { slug: "production", title: "Производство", href: "/modules/production", icon: "Factory", status: "planned", release: "2.0", group: "operations", scope: "Планирование на день и неделю, задания, масштабирование рецептур, потребность в сырье, фактический выпуск, брак, списания, партии, ответственные.", needs: "Технологические карты и складской учёт (версия 2.0)." },
  { slug: "recipes", title: "Технологические карты", href: "/modules/recipes", icon: "ScrollText", status: "planned", release: "2.0", group: "operations", scope: "Ингредиенты, масса, пекарские проценты, гидратация, закваска, режимы ферментации и выпечки, выход, версии рецептур, калькулятор себестоимости и рекомендованной цены.", needs: "Рецептуры от технолога. Доступ будет отдельно защищён разрешением «recipes.view»." },
  { slug: "assortment", title: "Ассортимент", href: "/modules/assortment", icon: "Croissant", status: "planned", release: "2.0", group: "commerce", scope: "Карточки товаров: артикул, штрихкод, состав, аллергены, пищевая ценность, вес, себестоимость, цена, наценка, сроки и условия хранения, доступность по точкам, маркировка. API каталога для интернет-магазина.", needs: "Утверждённый ассортимент и цены." },
  { slug: "warehouse", title: "Склад", href: "/modules/warehouse", icon: "Warehouse", status: "planned", release: "2.0", group: "operations", scope: "Сырьё и готовая продукция, несколько складов, приход, расход, перемещения, инвентаризация, списания, сроки годности, партии, минимальные остатки.", needs: "Номенклатура и склады." },
  { slug: "purchasing", title: "Закупки", href: "/modules/purchasing", icon: "ClipboardList", status: "planned", release: "2.0", group: "operations", scope: "Заявки поставщикам, история цен, рекомендации по закупкам на основе плана производства, продаж и остатков. Заявки не отправляются без подтверждения ответственного.", needs: "Склад и производство (версия 2.0)." },
  { slug: "orders", title: "Заказы", href: "/modules/orders", icon: "Receipt", status: "planned", release: "3.0", group: "commerce", scope: "Заказы интернет-магазина и предзаказы, статусы.", needs: "API сайта ХЛЕБНО — серверная часть сайта пока не сделана." },
  { slug: "delivery", title: "Доставка", href: "/modules/delivery", icon: "Bike", status: "planned", release: "3.0", group: "commerce", scope: "Маршруты, курьеры, статусы доставки, зоны (сейчас — Приморский район).", needs: "API сайта и, при необходимости, службы доставки." },
  { slug: "customers", title: "Клиенты", href: "/modules/customers", icon: "Users", status: "planned", release: "3.0", group: "commerce", scope: "База клиентов, история заказов, сегменты. С соблюдением 152-ФЗ.", needs: "API сайта и согласия на обработку персональных данных." },
  { slug: "marketing", title: "Маркетинг", href: "/modules/marketing", icon: "Megaphone", status: "planned", release: "3.0", group: "commerce", scope: "Кампании, промокоды, рассылки, эффективность каналов.", needs: "Данные продаж и сайта." },
  { slug: "staff", title: "Сотрудники", href: "/modules/staff", icon: "IdCard", status: "planned", release: "2.0", group: "people", scope: "Карточки сотрудников, графики смен, точки. Учётные записи и роли уже работают в «Настройках».", needs: "Штатное расписание." },
  { slug: "documents", title: "Документы", href: "/modules/documents", icon: "FileText", status: "planned", release: "2.0", group: "people", scope: "Единый реестр договоров и документов. Сейчас документы прикрепляются к проектам, позициям сметы, поставщикам и участникам.", needs: "—" },
  { slug: "analytics", title: "Аналитика", href: "/modules/analytics", icon: "ChartNoAxesCombined", status: "planned", release: "4.0", group: "system", scope: "Сводная аналитика сети, прогнозирование, сравнение точек.", needs: "Накопленные данные продаж и производства." },
  { slug: "ai", title: "AI-ассистент", href: "/modules/ai", icon: "Sparkles", status: "planned", release: "4.0", group: "system", scope: "Вопросы на естественном языке по разрешённым данным с указанием периода, источника и методики; прогнозы отделены от фактов; критические действия только с подтверждением.", needs: "Ключ AI-провайдера и правовое основание для передачи данных." },
  { slug: "integrations", title: "Интеграции", href: "/integrations", icon: "Plug", status: "active", permission: "settings.manage", group: "system", scope: "Точка Банк, iiko / Saby, 1С, сайт ХЛЕБНО, Telegram." },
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
