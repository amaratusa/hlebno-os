/** Русские подписи для перечислений. Значения совпадают с enum в prisma/schema.prisma. */

export const ROLE_LABELS = {
  OWNER: "Собственник",
  CEO: "Генеральный директор",
  ADMIN: "Администратор",
  FINANCE_MANAGER: "Финансовый менеджер",
  ACCOUNTANT: "Бухгалтер",
  OUTLET_MANAGER: "Управляющий точкой",
  TECHNOLOGIST: "Технолог",
  BAKER: "Пекарь",
  STOREKEEPER: "Кладовщик",
  SELLER: "Продавец",
  COURIER: "Курьер",
} as const;
export type RoleCode = keyof typeof ROLE_LABELS;
export const ROLES = Object.keys(ROLE_LABELS) as RoleCode[];

export const PROJECT_STATUS_LABELS = {
  DRAFT: "Черновик",
  ACTIVE: "В работе",
  ON_HOLD: "На паузе",
  COMPLETED: "Завершён",
  CANCELLED: "Отменён",
} as const;

export const BUDGET_ITEM_STATUS_LABELS = {
  PLANNED: "План",
  APPROVED: "Утверждено",
  ORDERED: "Заказано",
  DELIVERED: "Получено",
  CANCELLED: "Отменено",
} as const;

export const PAYMENT_STATUS_LABELS = {
  UNPAID: "Не оплачено",
  PARTIAL: "Частично оплачено",
  PAID: "Оплачено",
  CANCELLED: "Отменено",
} as const;

export const FUNDING_SOURCE_LABELS = {
  UNDEFINED: "Не определён",
  OWN_FUNDS: "Собственные средства",
  PARTICIPANT_CONTRIBUTION: "Вклад участника",
  PARTICIPANT_LOAN: "Заём участника",
  BANK_LOAN: "Банковский кредит",
  REVENUE: "Выручка",
  OTHER: "Другое",
} as const;

export const TASK_STATUS_LABELS = {
  TODO: "К выполнению",
  IN_PROGRESS: "В работе",
  BLOCKED: "Заблокировано",
  DONE: "Готово",
} as const;

export const SHARE_STATUS_LABELS = {
  NOT_DEFINED: "Не определена",
  DRAFT: "Обсуждается",
  AGREED: "Согласована",
  REGISTERED: "Зарегистрирована в ЕГРЮЛ",
} as const;

export const PARTICIPANT_KIND_LABELS = { PERSON: "Физическое лицо", COMPANY: "Юридическое лицо" } as const;

export const CONTRIBUTION_TYPE_LABELS = {
  CASH: "Денежный",
  PROPERTY: "Имущественный",
  INTANGIBLE: "Нематериальный",
} as const;

export const CONTRIBUTION_PURPOSE_LABELS = {
  CHARTER_CAPITAL: "В уставный капитал",
  PROPERTY_CONTRIBUTION: "Вклад в имущество ООО",
  OTHER_INVESTMENT: "Иное вложение",
} as const;

export const OPERATION_STATUS_LABELS = {
  PLANNED: "Запланировано",
  COMPLETED: "Проведено",
  CANCELLED: "Отменено",
} as const;

export const LOAN_STATUS_LABELS = {
  PLANNED: "Планируется",
  ACTIVE: "Действует",
  REPAID: "Погашен",
  CANCELLED: "Отменён",
} as const;

export const REPAYMENT_KIND_LABELS = { PRINCIPAL: "Основной долг", INTEREST: "Проценты" } as const;

export const PAYOUT_TYPE_LABELS = {
  DIVIDEND: "Дивиденды (распределение прибыли)",
  INVESTMENT_RETURN: "Возврат инвестиций",
  OTHER: "Другое",
} as const;

export const ACCOUNT_TYPE_LABELS = {
  BANK: "Расчётный счёт",
  CASH: "Наличные (касса)",
  CARD: "Карта",
  OTHER: "Другое",
} as const;

export const TX_KIND_LABELS = { INCOME: "Поступление", EXPENSE: "Расход", TRANSFER: "Перевод" } as const;

export const TX_STATUS_LABELS = {
  PENDING_APPROVAL: "На согласовании",
  PLANNED: "Запланировано",
  COMPLETED: "Проведено",
  CANCELLED: "Отменено",
} as const;

export const RECURRENCE_LABELS = {
  NONE: "Разовый",
  WEEKLY: "Еженедельно",
  MONTHLY: "Ежемесячно",
  QUARTERLY: "Ежеквартально",
} as const;

export const CATEGORY_GROUP_LABELS = {
  REVENUE: "Выручка",
  COGS: "Себестоимость",
  OPEX: "Операционные расходы",
  PAYROLL: "ФОТ",
  TAX: "Налоги",
  OTHER_INCOME: "Прочие доходы",
  OTHER_EXPENSE: "Прочие расходы",
  CAPEX: "Капитальные вложения",
  FINANCING_IN: "Финансирование: поступления",
  FINANCING_OUT: "Финансирование: выплаты",
} as const;

export const SUPPLIER_STATUS_LABELS = { PROSPECT: "Рассматривается", ACTIVE: "Работаем", ARCHIVED: "Архив" } as const;

export const OUTLET_STATUS_LABELS = {
  PLANNED: "Планируется",
  OPENING: "Открывается",
  OPEN: "Работает",
  CLOSED: "Закрыта",
} as const;

export const LEGAL_ENTITY_STATUS_LABELS = {
  PLANNED: "Планируется",
  REGISTERING: "Регистрация",
  ACTIVE: "Действует",
  CLOSED: "Закрыто",
} as const;

export function options<T extends Record<string, string>>(labels: T) {
  return Object.entries(labels).map(([value, label]) => ({ value, label }));
}

// ── Версия 2 ──
export const ITEM_KIND_LABELS = { RAW: "Сырьё", PACKAGING: "Упаковка", FINISHED: "Готовая продукция", OTHER: "Прочее" } as const;
export const MOVEMENT_TYPE_LABELS = {
  RECEIPT: "Приход", ISSUE: "Расход", TRANSFER: "Перемещение", WRITE_OFF: "Списание", ADJUSTMENT: "Корректировка",
  PRODUCTION_IN: "Выпуск продукции", PRODUCTION_OUT: "Расход на производство",
  SALE_CONSUMPTION: "Списание по продаже", SALE_RETURN: "Возврат по продаже",
} as const;
export const WRITE_OFF_MODE_LABELS = { FINISHED_STOCK: "Готовое изделие со склада", TECH_CARD: "По техкарте при продаже" } as const;
export const PURCHASE_STATUS_LABELS = { DRAFT: "Черновик", APPROVED: "Подтверждена", SENT: "Отправлена", RECEIVED: "Принята", CANCELLED: "Отменена" } as const;
export const RECIPE_STATUS_LABELS = { DRAFT: "Черновик", ACTIVE: "Действующая", ARCHIVED: "Архив" } as const;
export const INGREDIENT_ROLE_LABELS = { FLOUR: "Мука", WATER: "Вода / жидкость", STARTER: "Закваска", OTHER: "Прочее" } as const;
export const PRODUCTION_STATUS_LABELS = { PLANNED: "Запланировано", IN_PROGRESS: "В работе", DONE: "Выполнено", CANCELLED: "Отменено" } as const;
export const PAYMENT_METHOD_LABELS = { CASH: "Наличные", CARD: "Карта", SBP: "СБП", ONLINE: "Онлайн", MIXED: "Смешанная", OTHER: "Другое" } as const;
export const SALE_SOURCE_LABELS = { MANUAL: "Вручную", IMPORT: "Импорт", IIKO: "iiko", SABY: "Saby", SITE: "Сайт", POS: "Касса" } as const;
export const ORDER_STATUS_LABELS = { NEW: "Новый", CONFIRMED: "Подтверждён", IN_PRODUCTION: "В производстве", READY: "Готов", DELIVERING: "В доставке", DONE: "Выполнен", CANCELLED: "Отменён" } as const;
export const ORDER_SOURCE_LABELS = { SITE: "Сайт", PHONE: "Телефон", OUTLET: "В магазине", MESSENGER: "Мессенджер", YANDEX_EDA: "Яндекс Еда", KUPER: "Купер", OTHER: "Другое" } as const;
export const DELIVERY_CARRIER_LABELS = { OWN: "Свой курьер", AGGREGATOR: "Курьер агрегатора" } as const;
export const ORDER_PAYMENT_LABELS = { UNPAID: "Не оплачен", PARTIAL: "Частично", PAID: "Оплачен", REFUNDED: "Возврат" } as const;
export const DELIVERY_STATUS_LABELS = { PLANNED: "Ожидает курьера", ASSIGNED: "Назначен курьер", PICKED_UP: "Забран", IN_TRANSIT: "В пути", DELIVERED: "Доставлено", FAILED: "Не доставлено", PROBLEM: "Проблема", CANCELLED: "Отменено" } as const;
export const CAMPAIGN_STATUS_LABELS = { PLANNED: "Запланирована", ACTIVE: "Идёт", DONE: "Завершена", CANCELLED: "Отменена" } as const;
export const PAY_TYPE_LABELS = { HOURLY: "Почасовая", SHIFT: "За смену", MONTHLY: "Оклад" } as const;
export const EMPLOYEE_STATUS_LABELS = { ACTIVE: "Работает", FIRED: "Уволен" } as const;
export const SHIFT_STATUS_LABELS = { PLANNED: "План", DONE: "Отработана", ABSENT: "Неявка" } as const;
export const DOCUMENT_TYPE_LABELS = {
  CONTRACT: "Договор", INVOICE: "Счёт", ACT: "Акт", WAYBILL: "Накладная", LICENSE: "Лицензия / разрешение",
  CERTIFICATE: "Сертификат / декларация", LEASE: "Аренда", HR: "Кадровый", OTHER: "Прочее",
} as const;
export const DOCUMENT_STATUS_LABELS = { DRAFT: "Черновик", ACTIVE: "Действует", EXPIRED: "Истёк", ARCHIVED: "Архив" } as const;
export const WORK_TASK_STATUS_LABELS = { TODO: "К выполнению", IN_PROGRESS: "В работе", BLOCKED: "Заблокирована", DONE: "Готово" } as const;
export const PRIORITY_LABELS = { LOW: "Низкий", NORMAL: "Обычный", HIGH: "Высокий" } as const;
export const INTEGRATION_STATUS_LABELS = { NOT_CONFIGURED: "Не подключено", UNCHECKED: "Ключи заданы, не проверено", CONFIGURED: "Ключ задан", CONNECTED: "Подключено", ERROR: "Ошибка подключения" } as const;
export const WRITE_OFF_REASON_LABELS = {
  SPOILAGE: "Порча",
  DEFECT: "Брак",
  EXPIRED: "Истёк срок",
  STAFF_MEALS: "Собственные нужды / питание персонала",
  TASTING: "Дегустация",
  OTHER: "Прочее",
} as const;
export const WRITE_OFF_STATUS_LABELS = {
  DRAFT: "Черновик",
  POSTED: "Проведён",
  CANCELLED: "Отменён",
} as const;
export const POS_FINANCE_MODE_LABELS = {
  SHIFT: "По сменам",
  DAY: "По дням",
} as const;
export const PRODUCT_UNITS = ["шт", "кг", "г", "л", "упак"] as const;
export const STOCK_UNITS = ["кг", "л", "шт", "упак"] as const;

/** Количество в тысячных долях → строка «2,5». */
/** Количество для расхода сырья: малые доли кг и л — в граммах и миллилитрах (0,018 кг → «18 г»). */
export function formatQtyHuman(milli: number, unit: string): string {
  const abs = Math.abs(milli);
  if (abs < 1000 && (unit === "кг" || unit === "л")) return `${milli.toLocaleString("ru-RU")} ${unit === "кг" ? "г" : "мл"}`;
  return formatQty(milli, unit);
}
export function formatQty(milli: number | null | undefined, unit?: string): string {
  if (milli === null || milli === undefined) return "—";
  const s = (milli / 1000).toLocaleString("ru-RU", { maximumFractionDigits: 3 });
  return unit ? `${s} ${unit}` : s;
}

export const EDO_STATUS_LABELS = { NEW: "Новый", ACCEPTED: "Подписан", REJECTED: "Отклонён", NEEDS_CLARIFICATION: "Нужно уточнение" } as const;
export const EDO_OPERATOR_LABELS = { EMULATOR: "Эмулятор ЭДО", DIADOC: "Диадок", SABY: "СБИС (Saby)", FILE: "Файл (вручную)" } as const;
