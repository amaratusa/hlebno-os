"use client";

import { FolderTree } from "lucide-react";
import { ResourceManager } from "@/components/kit/resource-manager";

type Row = { id: string; name: string; sortOrder: number; _count: { products: number } };

export function CategoriesView({ rows, canEdit }: { rows: Row[]; canEdit: boolean }) {
  return (
    <ResourceManager<Row>
      title="Категории товаров"
      description="Группы ассортимента для витрины, аналитики и сайта. Удалить можно только пустую категорию."
      apiPath="/product-categories"
      entityLabel="Категория"
      newLabel="Категория"
      rows={rows}
      canEdit={canEdit}
      createInitial={{ sortOrder: rows.length * 10 + 10 }}
      fields={[
        { name: "name", label: "Название", type: "text", required: true },
        { name: "sortOrder", label: "Порядок сортировки", type: "integer", hint: "Меньше — выше в списке" },
      ]}
      search={(r) => r.name}
      empty={{ icon: <FolderTree />, title: "Категорий нет" }}
      columns={[
        { key: "name", header: "Категория", sort: (r) => r.name, cell: (r) => <span className="font-medium">{r.name}</span> },
        { key: "count", header: "Товаров", align: "right", sort: (r) => r._count.products, cell: (r) => <span className="num">{r._count.products}</span> },
        { key: "order", header: "Порядок", align: "right", sort: (r) => r.sortOrder, cell: (r) => <span className="num text-muted-foreground">{r.sortOrder}</span> },
      ]}
    />
  );
}
