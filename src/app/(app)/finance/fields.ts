import type { Field } from "@/components/kit/entity-form";
import { ACCOUNT_TYPE_LABELS, CATEGORY_GROUP_LABELS, RECURRENCE_LABELS, TX_KIND_LABELS, TX_STATUS_LABELS, options } from "@/lib/labels";

type Opt = { value: string; label: string }[];

export const txFields = (o: { accounts: Opt; incomeCats: Opt; expenseCats: Opt; outlets: Opt; suppliers: Opt; requestOnly: boolean }): Field[] => [
  { name: "kind", label: "Тип", type: "select", options: o.requestOnly ? [{ value: "EXPENSE", label: "Расход" }] : options(TX_KIND_LABELS), required: true },
  { name: "status", label: "Статус", type: "select", options: options(TX_STATUS_LABELS).filter((x) => x.value !== "PENDING_APPROVAL"), required: true, showIf: () => !o.requestOnly, hint: "Расход без права согласования уйдёт на согласование." },
  { name: "amountKop", label: "Сумма", type: "money", required: true },
  { name: "date", label: "Дата", type: "date", required: true },
  { name: "accountId", label: "Счёт", type: "select", options: o.accounts, required: true },
  { name: "toAccountId", label: "Счёт получателя", type: "select", options: o.accounts, required: true, showIf: (v) => v.kind === "TRANSFER" },
  { name: "categoryId", label: "Статья", type: "select", options: o.incomeCats, allowEmpty: true, showIf: (v) => v.kind === "INCOME" },
  { name: "categoryId", label: "Статья", type: "select", options: o.expenseCats, allowEmpty: true, showIf: (v) => v.kind === "EXPENSE" },
  { name: "description", label: "Описание", type: "text", required: true, wide: true },
  { name: "counterparty", label: "Контрагент", type: "text", showIf: (v) => v.kind !== "TRANSFER" },
  { name: "supplierId", label: "Поставщик", type: "select", options: o.suppliers, allowEmpty: true, showIf: (v) => v.kind === "EXPENSE" },
  { name: "outletId", label: "Торговая точка", type: "select", options: o.outlets, allowEmpty: true, emptyLabel: "Общая (без точки)" },
  { name: "recurrence", label: "Периодичность", type: "select", options: options(RECURRENCE_LABELS), required: true, showIf: (v) => v.status === "PLANNED" || o.requestOnly },
  { name: "recurrenceUntil", label: "Повторять до", type: "date", showIf: (v) => !!v.recurrence && v.recurrence !== "NONE" },
];

export const accountFields = (entities: Opt, outlets: Opt): Field[] => [
  { name: "name", label: "Название", type: "text", required: true, placeholder: "Расчётный счёт, Касса магазина…" },
  { name: "type", label: "Тип", type: "select", options: options(ACCOUNT_TYPE_LABELS), required: true },
  { name: "legalEntityId", label: "Юрлицо", type: "select", options: entities, required: true },
  { name: "outletId", label: "Точка", type: "select", options: outlets, allowEmpty: true },
  { name: "bankName", label: "Банк", type: "text" },
  { name: "openingBalanceKop", label: "Начальный остаток", type: "money", signed: true, hint: "Остаток на дату начала учёта" },
  { name: "openingDate", label: "Дата начала учёта", type: "date", required: true },
  { name: "isArchived", label: "В архиве", type: "checkbox" },
];

export const categoryFields: Field[] = [
  { name: "name", label: "Название", type: "text", required: true, wide: true },
  { name: "kind", label: "Тип", type: "select", options: [{ value: "INCOME", label: "Доход" }, { value: "EXPENSE", label: "Расход" }], required: true },
  { name: "group", label: "Группа отчёта", type: "select", options: options(CATEGORY_GROUP_LABELS), required: true, hint: "Определяет строку P&L и раздел Cash Flow" },
  { name: "isArchived", label: "В архиве", type: "checkbox" },
];
