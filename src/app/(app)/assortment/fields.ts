import type { Field } from "@/components/kit/entity-form";
import { options, PRODUCT_UNITS, WRITE_OFF_MODE_LABELS } from "@/lib/labels";
import { POS_COLORS } from "@/lib/pos/colors";

type Opt = { value: string; label: string };

export function productFields(o: { categories: Opt[]; suppliers: Opt[]; outlets: Opt[] }): Field[] {
  return [
    { name: "name", label: "Название", type: "text", required: true, wide: true, placeholder: "Например: Хлеб пшеничный на закваске" },
    { name: "categoryId", label: "Категория", type: "select", options: o.categories, allowEmpty: true, emptyLabel: "Без категории" },
    { name: "unit", label: "Единица продажи", type: "select", options: PRODUCT_UNITS.map((u) => ({ value: u, label: u })), required: true },
    { name: "sku", label: "Артикул", type: "text", placeholder: "Присвоится автоматически", hint: "Пусто — ПРЕФИКС категории + номер (например, ХЛ-0004). Не меняется при переименовании и смене категории." },
    { name: "pluCode", label: "Код PLU для весов", type: "text", hint: "До 6 цифр. Нужен весовым товарам: по нему касса узнаёт весовую этикетку" },
    { name: "barcode", label: "Штрихкод", type: "text", hint: "8–14 цифр (EAN-8/EAN-13)" },
    { name: "priceKop", label: "Цена продажи", type: "money" },
    { name: "manualCostKop", label: "Себестоимость вручную", type: "money", hint: "Используется, если нет действующей техкарты (например, для покупного товара)" },
    { name: "weightGrams", label: "Вес / выход, г", type: "integer", suffix: "г" },
    { name: "shelfLifeHours", label: "Срок годности, ч", type: "integer", suffix: "ч" },
    { name: "writeOffMode", label: "Списание при продаже", type: "select", options: options(WRITE_OFF_MODE_LABELS), required: true, wide: true, hint: "«Готовое изделие» — хлеб и выпечка, выпущенные заранее. «По техкарте» — кофе, напитки, собираемые позиции: при продаже списывается сырьё действующей техкарты." },
    { name: "isWeighted", label: "Весовой товар", type: "checkbox" },
    { name: "requiresMarking", label: "Требует маркировки", type: "checkbox" },
    { name: "supplierId", label: "Поставщик (для покупного товара)", type: "select", options: o.suppliers, allowEmpty: true, emptyLabel: "Собственное производство" },
    { name: "storage", label: "Условия хранения", type: "text" },
    { name: "description", label: "Описание", type: "textarea", wide: true },
    { name: "composition", label: "Состав", type: "textarea", wide: true },
    { name: "allergens", label: "Аллергены", type: "text", wide: true },
    { name: "nutrition", label: "Пищевая ценность", type: "text", wide: true, placeholder: "Белки, жиры, углеводы, ккал на 100 г" },
    { name: "outletIds", label: "Продаётся в точках", type: "multiselect", options: o.outlets, wide: true, hint: "Пусто — во всех точках" },
    { name: "posColor", label: "Цвет плитки на кассе", type: "select", options: Object.entries(POS_COLORS).map(([value, c]) => ({ value, label: c.label })), allowEmpty: true, emptyLabel: "По группе" },
    { name: "posSort", label: "Порядок на кассе", type: "integer", omitIfEmpty: true, hint: "Необязательно. Меньше — ближе к началу группы. Пустое поле не отправляется, порядок будет 0." },
    { name: "isActive", label: "Активен (в продаже)", type: "checkbox" },
    { name: "showOnSite", label: "Показывать на сайте", type: "checkbox" },
    { name: "needsKitchen", label: "Готовится на кухне (показывать на KDS)", type: "checkbox", wide: true, hint: "Включено — заказы с этой позицией попадают на экран кухни «Кухня (KDS)», а сама позиция выделяется как кухонная. Готовый хлеб с полки обычно выключен." },
  ];
}

export const productDefaults = { writeOffMode: "FINISHED_STOCK", unit: "шт", isActive: true, showOnSite: false, needsKitchen: false, isWeighted: false, requiresMarking: false, outletIds: [] };
