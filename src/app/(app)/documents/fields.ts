import type { Field } from "@/components/kit/entity-form";
import { DOCUMENT_STATUS_LABELS, DOCUMENT_TYPE_LABELS, options } from "@/lib/labels";

type Opt = { value: string; label: string };
export function documentFields(entities: Opt[], suppliers: Opt[]): Field[] {
  return [
    { name: "title", label: "Название", type: "text", required: true, wide: true, placeholder: "Например: Договор аренды помещения" },
    { name: "type", label: "Тип", type: "select", required: true, options: options(DOCUMENT_TYPE_LABELS) },
    { name: "status", label: "Статус", type: "select", required: true, options: options(DOCUMENT_STATUS_LABELS) },
    { name: "number", label: "Номер", type: "text" },
    { name: "docDate", label: "Дата документа", type: "date" },
    { name: "validUntil", label: "Действует до", type: "date", hint: "За 30 дней до окончания появится напоминание" },
    { name: "amountKop", label: "Сумма", type: "money" },
    { name: "legalEntityId", label: "Юрлицо", type: "select", options: entities, allowEmpty: true, emptyLabel: "Общий для сети" },
    { name: "supplierId", label: "Поставщик", type: "select", options: suppliers, allowEmpty: true, emptyLabel: "—" },
    { name: "counterparty", label: "Контрагент (если не поставщик)", type: "text", wide: true },
    { name: "notes", label: "Заметки", type: "textarea", wide: true },
  ];
}
