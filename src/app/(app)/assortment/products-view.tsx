"use client";

import { useRouter } from "next/navigation";
import { Croissant } from "lucide-react";
import { ResourceManager } from "@/components/kit/resource-manager";
import { ImportDialog } from "@/components/kit/import-dialog";
import { ExportMenu } from "@/components/kit/export-menu";
import { Pill } from "@/components/kit/page";
import { formatBp, formatRub } from "@/lib/money";
import { productDefaults, productFields } from "./fields";

export interface ProductRow {
  id: string; name: string; sku: string | null; unit: string; priceKop: number | null; costKop: number | null; costSource: "recipe" | "manual" | null;
  marginBp: number | null; markupBp: number | null; isActive: boolean; showOnSite: boolean; category: { id: string; name: string; skuPrefix?: string | null } | null; categoryId: string | null;
  weightGrams: number | null; recipeId: string | null; [k: string]: unknown;
}
type Opt = { value: string; label: string };

export function ProductsView({ rows, options, canEdit, canExport }: { rows: ProductRow[]; options: { categories: Opt[]; suppliers: Opt[]; outlets: Opt[] }; canEdit: boolean; canExport: boolean }) {
  const router = useRouter();
  return (
    <ResourceManager<ProductRow>
      title="Ассортимент"
      description="Карточки товаров: цена, себестоимость (по действующей техкарте или вручную), маржа и наценка, доступность по точкам и на сайте."
      apiPath="/products"
      entityLabel="Товар"
      newLabel="Товар"
      rows={rows}
      canEdit={canEdit}
      fields={productFields(options)}
      createInitial={productDefaults}
      onRowClick={(r) => router.push(`/assortment/${r.id}`)}
      onCreated={(r) => router.push(`/assortment/${r.id}`)}
      search={(r) => `${r.name} ${r.sku ?? ""} ${(r.sku ?? "").replace(/-/g, "")} ${r.prevSku ?? ""} ${r.pluCode ?? ""} ${r.category?.name ?? ""}`}
      searchPlaceholder="Название, артикул, категория"
      filters={[
        { key: "cat", label: "Категория", options: options.categories, get: (r) => r.categoryId },
        { key: "act", label: "Статус", options: [{ value: "1", label: "Активные" }, { value: "0", label: "Сняты с продажи" }], get: (r) => (r.isActive ? "1" : "0") },
      ]}
      headerActions={
        <>
          {canEdit && (
            <ImportDialog
              title="Импорт товаров"
              url="/import/products"
              description="CSV или Excel. Колонки: название, артикул, PLU, штрихкод, категория, единица, цена, себестоимость, вес. Существующие товары (по артикулу, прежнему коду или названию) обновляются, их артикул не меняется. Новым товарам без артикула он присвоится по категории."
            />
          )}
          {canExport && <ExportMenu kind="products" />}
        </>
      }
      empty={{ icon: <Croissant />, title: "Ассортимент пока пуст", description: "Добавьте товары вручную или загрузите список из Excel. Себестоимость подтянется из техкарты." }}
      columns={[
        { key: "sku", header: "Артикул", hideSm: true, sort: (r) => r.sku ?? "", cell: (r) => <span className="num text-xs font-semibold whitespace-nowrap" data-testid="product-sku">{r.sku ?? "—"}</span> },
        { key: "name", header: "Товар", sort: (r) => r.name, cell: (r) => (
          <div className="min-w-0">
            <div className="truncate font-medium">{r.name}</div>
            <div className="truncate text-xs text-muted-foreground">{r.sku && <span className="num font-semibold text-foreground md:hidden">{r.sku} · </span>}{[r.category?.name, r.weightGrams ? `${r.weightGrams} г` : null, r.writeOffMode === "TECH_CARD" ? "списание по техкарте" : null].filter(Boolean).join(" · ") || "—"}</div>
          </div>
        ) },
        { key: "price", header: "Цена", align: "right", sort: (r) => r.priceKop, cell: (r) => <span className="num">{r.priceKop === null ? "—" : formatRub(r.priceKop)}</span> },
        { key: "cost", header: "Себестоимость", align: "right", hideSm: true, sort: (r) => r.costKop, cell: (r) => (
          <span className="num">{r.costKop === null ? "—" : formatRub(r.costKop)}{r.costSource && <span className="ml-1 text-[11px] text-muted-foreground">{r.costSource === "recipe" ? "техкарта" : "вручную"}</span>}</span>
        ) },
        { key: "margin", header: "Маржа", align: "right", sort: (r) => r.marginBp, cell: (r) => r.marginBp === null ? <span className="text-muted-foreground">—</span> : <Pill tone={r.marginBp < 3000 ? "danger" : r.marginBp < 5000 ? "warning" : "olive"}>{formatBp(r.marginBp)}</Pill> },
        { key: "markup", header: "Наценка", align: "right", hideSm: true, sort: (r) => r.markupBp, cell: (r) => <span className="num">{r.markupBp === null ? "—" : formatBp(r.markupBp)}</span> },
        { key: "status", header: "Статус", hideSm: true, cell: (r) => (
          <div className="flex flex-wrap gap-1">{r.isActive ? <Pill tone="olive">В продаже</Pill> : <Pill>Снят</Pill>}{r.showOnSite && <Pill tone="info">Сайт</Pill>}</div>
        ) },
      ]}
    />
  );
}
