import type { Field } from "@/components/kit/entity-form";
import { BUDGET_ITEM_STATUS_LABELS, FUNDING_SOURCE_LABELS, PROJECT_STATUS_LABELS, TASK_STATUS_LABELS, options } from "@/lib/labels";

type Opt = { value: string; label: string }[];

export const projectFields = (entities: Opt, outlets: Opt): Field[] => [
  { name: "name", label: "Название проекта", type: "text", required: true, wide: true },
  { name: "legalEntityId", label: "Юрлицо", type: "select", options: entities, required: true },
  { name: "outletId", label: "Торговая точка", type: "select", options: outlets, allowEmpty: true },
  { name: "city", label: "Город", type: "text", required: true },
  { name: "address", label: "Адрес", type: "text", placeholder: "Уточняется" },
  { name: "targetDate", label: "Плановая дата открытия", type: "date" },
  { name: "status", label: "Статус", type: "select", options: options(PROJECT_STATUS_LABELS), required: true },
  { name: "budgetLimitKop", label: "Лимит бюджета", type: "money", hint: "Необязательно. При превышении появится предупреждение." },
  { name: "description", label: "Описание", type: "textarea" },
];

export const itemFields = (categories: Opt, suppliers: Opt, users: Opt): Field[] => [
  { name: "name", label: "Наименование", type: "text", required: true, wide: true },
  { name: "categoryId", label: "Категория", type: "select", options: categories, required: true },
  { name: "status", label: "Статус", type: "select", options: options(BUDGET_ITEM_STATUS_LABELS), required: true },
  { name: "plannedKop", label: "Плановая стоимость", type: "money", required: true },
  { name: "actualCostKop", label: "Фактическая стоимость по документу", type: "money", hint: "Сумма по счёту/договору. Пусто — факт считается по подтверждённым оплатам." },
  { name: "quantity", label: "Количество", type: "number" },
  { name: "unit", label: "Ед. изм.", type: "text", placeholder: "шт" },
  { name: "supplierId", label: "Поставщик", type: "select", options: suppliers, allowEmpty: true },
  { name: "responsibleId", label: "Ответственный", type: "select", options: users, allowEmpty: true },
  { name: "deliveryDate", label: "Срок поставки", type: "date" },
  { name: "dueDate", label: "Срок оплаты", type: "date" },
  { name: "fundingSource", label: "Источник финансирования", type: "select", options: options(FUNDING_SOURCE_LABELS), required: true },
  { name: "fundingNote", label: "Комментарий к источнику", type: "text" },
  { name: "comment", label: "Комментарий", type: "textarea" },
];

export const taskFields = (users: Opt, checklists: string[]): Field[] => [
  { name: "title", label: "Задача", type: "text", required: true, wide: true },
  { name: "checklist", label: "Чек-лист", type: "text", placeholder: checklists.join(", ") || "Общее" },
  { name: "status", label: "Статус", type: "select", options: options(TASK_STATUS_LABELS), required: true },
  { name: "assigneeId", label: "Ответственный", type: "select", options: users, allowEmpty: true },
  { name: "dueDate", label: "Срок", type: "date" },
  { name: "description", label: "Описание", type: "textarea" },
];
