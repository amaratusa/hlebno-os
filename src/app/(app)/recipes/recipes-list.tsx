"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { NotebookPen, Plus, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader, Pill, Section } from "@/components/kit/page";
import { DataTable } from "@/components/kit/data-table";
import { formatBp, formatRub } from "@/lib/money";
import { options, RECIPE_STATUS_LABELS } from "@/lib/labels";

interface Row {
  id: string; name: string; version: number; status: keyof typeof RECIPE_STATUS_LABELS; yieldQty: number; product: { name: string; priceKop: number | null } | null;
  ingredientCount: number; unitCostKop: number; batchCostKop: number; hydrationBp: number | null; missingPrices: number; recommendedPriceKop: number | null;
}

export function RecipesList({ rows, canEdit }: { rows: Row[]; canEdit: boolean }) {
  const router = useRouter();
  const add = canEdit && <Button size="sm" asChild><Link href="/recipes/new"><Plus /> Техкарта</Link></Button>;
  return (
    <>
      <PageHeader title="Технологические карты" description="Рецептуры с версиями, пекарскими процентами, гидратацией и себестоимостью по текущим ценам сырья. Доступ — только у ролей с правом на рецептуры." actions={canEdit ? <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" asChild><Link href="/recipes/import"><Upload /> Импорт из Excel</Link></Button>{add}</div> : undefined} />
      <Section>
        <DataTable
          rows={rows}
          onRowClick={(r) => router.push(`/recipes/${r.id}`)}
          search={(r) => `${r.name} ${r.product?.name ?? ""}`}
          filters={[{ key: "st", label: "Статус", options: options(RECIPE_STATUS_LABELS), get: (r) => r.status }]}
          initialFilters={{}}
          empty={<EmptyState icon={<NotebookPen />} title="Техкарт пока нет" description="Создайте первую техкарту: состав, выход, потери, технология. Себестоимость посчитается автоматически." action={add} />}
          columns={[
            { key: "name", header: "Техкарта", sort: (r) => r.name, cell: (r) => (
              <div className="min-w-0"><div className="truncate font-medium">{r.name} <span className="text-xs text-muted-foreground">v{r.version}</span></div><div className="truncate text-xs text-muted-foreground">{r.product?.name ?? "без товара"} · выход {r.yieldQty} шт · сырья {r.ingredientCount}</div></div>
            ) },
            { key: "st", header: "Статус", cell: (r) => <Pill tone={r.status === "ACTIVE" ? "olive" : r.status === "DRAFT" ? "warning" : "neutral"}>{RECIPE_STATUS_LABELS[r.status]}</Pill> },
            { key: "hyd", header: "Гидратация", align: "right", hideSm: true, cell: (r) => <span className="num">{formatBp(r.hydrationBp)}</span> },
            { key: "cost", header: "Себест. 1 шт", align: "right", sort: (r) => r.unitCostKop, cell: (r) => (
              <span className="num">{formatRub(r.unitCostKop)}{r.missingPrices > 0 && <Pill tone="warning" className="ml-1.5">нет цен: {r.missingPrices}</Pill>}</span>
            ) },
            { key: "price", header: "Цена / рекоменд.", align: "right", hideSm: true, cell: (r) => (
              <span className="num">{r.product?.priceKop != null ? formatRub(r.product.priceKop) : "—"} <span className="text-muted-foreground">/ {r.recommendedPriceKop === null ? "—" : formatRub(r.recommendedPriceKop)}</span></span>
            ) },
          ]}
        />
      </Section>
    </>
  );
}
