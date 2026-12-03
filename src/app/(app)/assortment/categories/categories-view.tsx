"use client";

import { FolderTree } from "lucide-react";
import { ResourceManager } from "@/components/kit/resource-manager";

type Row = { id: string; name: string; skuPrefix: string | null; sortOrder: number; _count: { products: number } };

export function CategoriesView({ rows, canEdit }: { rows: Row[]; canEdit: boolean }) {
  return (
    <ResourceManager<Row>
      title="Категории товаров"
      description="Группы ассортимента для витрины, аналитики и сайта. У каждой категории свой префикс артикулов: товары получают ПРЕФИКС-0001, ПРЕФИКС-0002… Удалить можно только пустую категорию."
      apiPath="/product-categories"
      entityLabel="Категория"
      newLabel="Категория"
      rows={rows}
      canEdit={canEdit}
      createInitial={{ sortOrder: rows.length * 10 + 10 }}
      fields={[
        { name: "name", label: "Название", type: "text", required: true },
        { name: "skuPrefix", label: "Префикс артикула", type: "text", placeholder: "Например: ХЛ", hint: "2–4 буквы или цифры. Пусто — подберётся по названию. Смена префикса не меняет уже выданные артикулы: новый префикс получат только новые товары." },
        { name: "sortOrder", label: "Порядок сортировки", type: "integer", hint: "Меньше — выше в списке" },
      ]}
      search={(r) => `${r.name} ${r.skuPrefix ?? ""}`}
      empty={{ icon: <FolderTree />, title: "Категорий нет" }}
      columns={[
        { key: "name", header: "Категория", sort: (r) => r.name, cell: (r) => <span className="font-medium">{r.name}</span> },
        { key: "prefix", header: "Префикс", sort: (r) => r.skuPrefix ?? "", cell: (r) => r.skuPrefix ? <span className="num rounded bg-muted px-1.5 py-0.5 text-xs font-semibold" title={`Артикулы: ${r.skuPrefix}-0001, ${r.skuPrefix}-0002…`}>{r.skuPrefix}</span> : <span className="text-muted-foreground">—</span> },
        { key: "count", header: "Товаров", align: "right", sort: (r) => r._count.products, cell: (r) => <span className="num">{r._count.products}</span> },
        { key: "order", header: "Порядок", align: "right", sort: (r) => r.sortOrder, cell: (r) => <span className="num text-muted-foreground">{r.sortOrder}</span> },
      ]}
    />
  );
}
