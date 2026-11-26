import type { Field } from "@/components/kit/entity-form";
import {
  CONTRIBUTION_PURPOSE_LABELS, CONTRIBUTION_TYPE_LABELS, LOAN_STATUS_LABELS, OPERATION_STATUS_LABELS,
  PARTICIPANT_KIND_LABELS, PAYOUT_TYPE_LABELS, REPAYMENT_KIND_LABELS, SHARE_STATUS_LABELS, options,
} from "@/lib/labels";

export const participantFields = (entities: { value: string; label: string }[]): Field[] => [
  { name: "displayName", label: "Имя / наименование", type: "text", required: true, wide: true },
  { name: "kind", label: "Тип", type: "select", options: options(PARTICIPANT_KIND_LABELS), required: true },
  { name: "legalEntityId", label: "ООО", type: "select", options: entities, required: true },
  { name: "shareStatus", label: "Статус доли", type: "select", options: options(SHARE_STATUS_LABELS), required: true },
  { name: "shareBp", label: "Доля в уставном капитале, %", type: "percent", hint: "Оставьте пустым, пока доля не согласована. Система не предполагает доли.", showIf: (v) => v.shareStatus !== "NOT_DEFINED" },
  { name: "charterContributionKop", label: "Номинал доли (вклад в УК)", type: "money", hint: "По уставу/решению. Факт оплаты вносится вкладом." },
  { name: "contact", label: "Контакт", type: "text" },
  { name: "notes", label: "Заметки", type: "textarea", wide: true },
];

export const contributionFields: Field[] = [
  { name: "purpose", label: "Назначение", type: "select", options: options(CONTRIBUTION_PURPOSE_LABELS), required: true, wide: true },
  { name: "type", label: "Вид вклада", type: "select", options: options(CONTRIBUTION_TYPE_LABELS), required: true },
  { name: "status", label: "Статус", type: "select", options: options(OPERATION_STATUS_LABELS), required: true },
  { name: "amountKop", label: "Сумма / оценка", type: "money", required: true },
  { name: "date", label: "Дата", type: "date", required: true },
  { name: "valuationAgreed", label: "Оценка неденежного вклада согласована", type: "checkbox", wide: true, showIf: (v) => v.type !== "CASH" },
  { name: "valuationNote", label: "Основание оценки", type: "textarea", wide: true, showIf: (v) => v.type !== "CASH" },
  { name: "comment", label: "Комментарий", type: "textarea", wide: true },
];

export const loanFields: Field[] = [
  { name: "principalKop", label: "Сумма займа", type: "money", required: true },
  { name: "annualRateBp", label: "Ставка, % годовых", type: "percent", hint: "Пусто — беспроцентный или не определено" },
  { name: "issuedAt", label: "Дата выдачи", type: "date", required: true },
  { name: "dueDate", label: "Срок возврата", type: "date" },
  { name: "status", label: "Статус", type: "select", options: options(LOAN_STATUS_LABELS), required: true },
  { name: "terms", label: "Условия договора", type: "textarea", wide: true },
];

export const repaymentFields: Field[] = [
  { name: "amountKop", label: "Сумма", type: "money", required: true },
  { name: "date", label: "Дата", type: "date", required: true },
  { name: "kind", label: "Что гасится", type: "select", options: options(REPAYMENT_KIND_LABELS), required: true },
  { name: "status", label: "Статус", type: "select", options: options(OPERATION_STATUS_LABELS), required: true },
  { name: "comment", label: "Комментарий", type: "text", wide: true },
];

export const payoutFields: Field[] = [
  { name: "type", label: "Тип выплаты", type: "select", options: options(PAYOUT_TYPE_LABELS), required: true, wide: true, hint: "Дивиденды — только по решению общего собрания из чистой прибыли." },
  { name: "amountKop", label: "Сумма", type: "money", required: true },
  { name: "date", label: "Дата", type: "date", required: true },
  { name: "periodLabel", label: "Период", type: "text", placeholder: "напр. 2027 год" },
  { name: "status", label: "Статус", type: "select", options: options(OPERATION_STATUS_LABELS), required: true },
  { name: "comment", label: "Комментарий", type: "textarea", wide: true },
];
