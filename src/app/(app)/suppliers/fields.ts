import type { Field } from "@/components/kit/entity-form";
import { SUPPLIER_STATUS_LABELS, options } from "@/lib/labels";

export const supplierFields: Field[] = [
  { name: "name", label: "Название", type: "text", required: true, wide: true },
  { name: "status", label: "Статус", type: "select", options: options(SUPPLIER_STATUS_LABELS), required: true },
  { name: "inn", label: "ИНН", type: "text", placeholder: "10 или 12 цифр" },
  { name: "kpp", label: "КПП", type: "text" },
  { name: "phone", label: "Телефон", type: "text" },
  { name: "email", label: "Email", type: "email" },
  { name: "website", label: "Сайт", type: "text" },
  { name: "address", label: "Адрес", type: "text", wide: true },
  { name: "assortment", label: "Ассортимент", type: "textarea", wide: true },
  { name: "paymentTerms", label: "Условия оплаты", type: "text", placeholder: "предоплата, отсрочка 14 дней…" },
  { name: "deliverySchedule", label: "График поставок", type: "text" },
  { name: "minOrderKop", label: "Минимальный заказ", type: "money" },
  { name: "comment", label: "Комментарий", type: "textarea", wide: true },
];

export const contactFields: Field[] = [
  { name: "name", label: "Имя", type: "text", required: true },
  { name: "position", label: "Должность", type: "text" },
  { name: "phone", label: "Телефон", type: "text" },
  { name: "email", label: "Email", type: "email" },
];

export const priceFields: Field[] = [
  { name: "itemName", label: "Позиция", type: "text", required: true, wide: true, placeholder: "Мука пшеничная в/с" },
  { name: "unit", label: "Единица", type: "text", required: true, placeholder: "кг, шт, л" },
  { name: "priceKop", label: "Цена за единицу", type: "money", required: true },
  { name: "validFrom", label: "Действует с", type: "date", required: true },
  { name: "comment", label: "Комментарий", type: "text", wide: true },
];
