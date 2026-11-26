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
