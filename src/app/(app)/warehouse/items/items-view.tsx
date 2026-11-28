"use client";

import { Package } from "lucide-react";
import { ResourceManager } from "@/components/kit/resource-manager";
import { ImportDialog } from "@/components/kit/import-dialog";
import { Pill } from "@/components/kit/page";
import { formatRub } from "@/lib/money";
import { formatQty, ITEM_KIND_LABELS, options, STOCK_UNITS } from "@/lib/labels";

type Opt = { value: string; label: string };
interface Row { id: string; name: string; sku: string | null; kind: keyof typeof ITEM_KIND_LABELS; unit: string; minQtyMilli: number | null; costKop: number | null; shelfLifeDays: number | null; isArchived: boolean; supplier: { name: string } | null; product: { name: string } | null; [k: string]: unknown }

export function ItemsView({ rows, suppliers, products, recipes, canEdit }: { rows: Row[]; suppliers: Opt[]; products: Opt[]; recipes: Opt[]; canEdit: boolean }) {
  return (
    <ResourceManager<Row>
      title="Номенклатура"
      description="Сырьё, упаковка и готовая продукция для складского учёта, техкарт и закупок. Учётная цена обновляется при каждом приходе с ценой."
      apiPath="/stock-items"
      entityLabel="Позиция"
      newLabel="Позиция"
      rows={rows}
      canEdit={canEdit}
      createInitial={{ kind: "RAW", unit: "кг" }}
      deleteHint="Позицию, по которой были движения или которая входит в техкарты, удалить нельзя — отправьте её в архив."
      headerActions={canEdit && (
        <ImportDialog title="Импорт номенклатуры" url="/import/stock-items"
          description="CSV или Excel. Колонки: название, артикул, тип (сырьё/упаковка/готовая продукция), единица (кг, л, шт, упак), цена, минимальный остаток, срок годности (дней). Совпадения по артикулу или названию обновляются." />
      )}
      fields={[
        { name: "name", label: "Название", type: "text", required: true, wide: true, placeholder: "Например: Мука пшеничная в/с" },
        { name: "kind", label: "Тип", type: "select", required: true, options: options(ITEM_KIND_LABELS) },
        { name: "unit", label: "Единица учёта", type: "select", required: true, options: STOCK_UNITS.map((u) => ({ value: u, label: u })) },
        { name: "sku", label: "Артикул", type: "text" },
        { name: "costKop", label: "Учётная цена за единицу", type: "money" },
        { name: "minQtyMilli", label: "Минимальный остаток", type: "qty", hint: "Ниже — предупреждение и рекомендация к закупке" },
        { name: "shelfLifeDays", label: "Срок годности, дней", type: "integer", suffix: "дн" },
        { name: "supplierId", label: "Основной поставщик", type: "select", options: suppliers, allowEmpty: true, emptyLabel: "Не указан" },
        { name: "productId", label: "Товар ассортимента", type: "select", options: products, allowEmpty: true, emptyLabel: "Не связан", showIf: (v) => v.kind === "FINISHED" },
        { name: "semiRecipeFamilyId", label: "Заготовка: расходуется по техкарте", type: "select", options: recipes, allowEmpty: true, emptyLabel: "Обычная позиция", wide: true, hint: "Для полуфабрикатов (сироп, соус, начинка): при продаже напитка или блюда вместо заготовки списывается сырьё её техкарты" },
        { name: "storage", label: "Условия хранения", type: "text", wide: true },
        { name: "isArchived", label: "В архиве", type: "checkbox" },
      ]}
      search={(r) => `${r.name} ${r.sku ?? ""}`}
      filters={[
        { key: "kind", label: "Тип", options: options(ITEM_KIND_LABELS), get: (r) => r.kind },
        { key: "arch", label: "Статус", options: [{ value: "0", label: "Активные" }, { value: "1", label: "Архив" }], get: (r) => (r.isArchived ? "1" : "0") },
      ]}
      empty={{ icon: <Package />, title: "Номенклатура пуста", description: "Добавьте сырьё и упаковку — они понадобятся для техкарт, закупок и остатков." }}
      columns={[
        { key: "name", header: "Позиция", sort: (r) => r.name, cell: (r) => (
          <div className="min-w-0"><div className="truncate font-medium">{r.name}{r.isArchived && <Pill className="ml-1.5">архив</Pill>}</div><div className="truncate text-xs text-muted-foreground">{[r.sku, r.supplier?.name, r.product ? `товар: ${r.product.name}` : null, r.semiRecipeFamilyId ? "заготовка" : null].filter(Boolean).join(" · ") || "—"}</div></div>
        ) },
        { key: "kind", header: "Тип", hideSm: true, cell: (r) => <Pill>{ITEM_KIND_LABELS[r.kind]}</Pill> },
        { key: "cost", header: "Цена", align: "right", sort: (r) => r.costKop, cell: (r) => <span className="num">{r.costKop === null ? "—" : `${formatRub(r.costKop)}/${r.unit}`}</span> },
        { key: "min", header: "Минимум", align: "right", hideSm: true, cell: (r) => <span className="num text-muted-foreground">{formatQty(r.minQtyMilli, r.unit)}</span> },
        { key: "life", header: "Срок", align: "right", hideSm: true, cell: (r) => <span className="num text-muted-foreground">{r.shelfLifeDays ? `${r.shelfLifeDays} дн` : "—"}</span> },
      ]}
    />
  );
}
