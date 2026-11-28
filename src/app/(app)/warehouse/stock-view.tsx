"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRightLeft, PackageSearch, ShoppingCart, Warehouse } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EmptyState, Metric, PageHeader, Pill, Section } from "@/components/kit/page";
import { DataTable } from "@/components/kit/data-table";
import { ExportMenu } from "@/components/kit/export-menu";
import { formatRub } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import { formatQty, formatQtyHuman, ITEM_KIND_LABELS, options } from "@/lib/labels";
import { MovementDialog } from "./movement-dialog";

type Opt = { value: string; label: string };
interface Item {
  id: string; name: string; sku: string | null; kind: keyof typeof ITEM_KIND_LABELS; unit: string; minQtyMilli: number | null; costKop: number | null;
  onHandMilli: number; negative?: boolean; perWarehouse: Record<string, number>; valueKop: number | null; belowMin: boolean; supplier: { name: string } | null;
}
interface Data {
  items: Item[];
  warehouses: { id: string; name: string; isArchived: boolean }[];
  warnings?: { negative: { itemId: string; name: string; unit: string; warehouse: string; qtyMilli: number }[]; missingCards: { id: string; name: string }[] };
  expiring: { id: string; expiryDate: string; qtyMilli: number; batchCode: string | null; item: { name: string; unit: string }; warehouse: { name: string } }[];
}

export function StockView({ data, warehouses, items, canEdit, canPurchase }: { data: Data; warehouses: Opt[]; items: Opt[]; canEdit: boolean; canPurchase: boolean }) {
  const [wh, setWh] = useState("all");
  const [move, setMove] = useState<Record<string, unknown> | null>(null);
  const rows = useMemo(
    () => data.items.map((i) => {
      const qty = wh === "all" ? i.onHandMilli : (i.perWarehouse[wh] ?? 0);
      return { ...i, qty, value: i.costKop === null ? null : Math.round((qty * i.costKop) / 1000) };
    }),
    [data.items, wh],
  );
  const total = rows.reduce((s, r) => s + (r.value ?? 0), 0);
  const below = data.items.filter((i) => i.belowMin);
  const noWarehouses = data.warehouses.length === 0;

  return (
    <>
      <PageHeader
        title="Склад"
        description="Остатки считаются по движениям: приходы, расходы, перемещения, списания, выпуск продукции и инвентаризации."
        actions={
          <>
            <ExportMenu kind="stock" />
            {canEdit && !noWarehouses && <Button size="sm" onClick={() => setMove({})}><ArrowRightLeft /> Операция</Button>}
          </>
        }
      />
      {noWarehouses ? (
        <Section padded>
          <EmptyState icon={<Warehouse />} title="Склады не созданы" description="Создайте хотя бы один склад (производство, точка продаж), затем заведите номенклатуру сырья и упаковки."
            action={canEdit && <Button size="sm" asChild><Link href="/warehouse/settings">Создать склад</Link></Button>} />
        </Section>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Metric label="Стоимость запасов" value={formatRub(total)} hint={wh === "all" ? "все склады, по учётной цене" : "выбранный склад"} />
            <Metric label="Позиций" value={String(data.items.length)} />
            <Metric label="Ниже минимума" value={String(below.length)} tone={below.length ? "warning" : "default"} hint={below.length ? "нужна закупка" : "всё в норме"} />
            <Metric label="Срок годности ≤ 7 дней" value={String(data.expiring.length)} tone={data.expiring.length ? "danger" : "default"} hint="партии" />
          </div>
          {data.warnings && data.warnings.negative.length > 0 && (
            <div className="mb-4 rounded-lg border border-destructive/40 bg-danger-soft px-3 py-2 text-sm" role="alert">
              <div className="font-medium">Отрицательные остатки: {data.warnings.negative.length}</div>
              <p className="mt-0.5 text-muted-foreground">Продажи по техкарте не блокируются при нехватке сырья. Оприходуйте поставку или проведите инвентаризацию — остаток сам не исправится.</p>
              <ul className="mt-1 space-y-0.5">
                {data.warnings.negative.slice(0, 6).map((n) => <li key={`${n.itemId}${n.warehouse}`}>{n.name} · {n.warehouse}: <span className="num font-medium">{formatQtyHuman(n.qtyMilli, n.unit)}</span></li>)}
                {data.warnings.negative.length > 6 && <li className="text-muted-foreground">и ещё {data.warnings.negative.length - 6}</li>}
              </ul>
            </div>
          )}
          {data.warnings && data.warnings.missingCards.length > 0 && (
            <div className="mb-4 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-sm" role="alert">
              Нет действующей техкарты у товаров с режимом «по техкарте при продаже»: {data.warnings.missingCards.slice(0, 5).map((p) => p.name).join(", ")}{data.warnings.missingCards.length > 5 ? ` и ещё ${data.warnings.missingCards.length - 5}` : ""}. Сырьё при их продаже не списывается.
            </div>
          )}
          {below.length > 0 && canPurchase && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-sm">
              <span>Ниже минимального остатка: {below.slice(0, 4).map((b) => b.name).join(", ")}{below.length > 4 ? ` и ещё ${below.length - 4}` : ""}.</span>
              <Button size="sm" variant="outline" asChild><Link href="/purchasing/recommendations"><ShoppingCart /> Рекомендации к закупке</Link></Button>
            </div>
          )}
          <Section>
            <DataTable
              rows={rows}
              toolbar={
                <Select value={wh} onValueChange={setWh}>
                  <SelectTrigger className="h-8 w-48" aria-label="Склад"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Все склады</SelectItem>
                    {data.warehouses.map((w) => <SelectItem key={w.id} value={w.id}>{w.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              }
              search={(r) => `${r.name} ${r.sku ?? ""}`}
              searchPlaceholder="Позиция или артикул"
              filters={[
                { key: "kind", label: "Тип", options: options(ITEM_KIND_LABELS), get: (r) => r.kind },
                { key: "low", label: "Остаток", options: [{ value: "low", label: "Ниже минимума" }, { value: "ok", label: "В норме" }], get: (r) => (r.belowMin ? "low" : "ok") },
              ]}
              actions={canEdit ? [
                { label: "Приход", onSelect: (r) => setMove({ type: "RECEIPT", itemId: r.id, unitCostKop: r.costKop }) },
                { label: "Расход", onSelect: (r) => setMove({ type: "ISSUE", itemId: r.id, warehouseId: wh !== "all" ? wh : undefined }) },
                { label: "Перемещение", onSelect: (r) => setMove({ type: "TRANSFER", itemId: r.id }) },
                { label: "Списание", onSelect: (r) => setMove({ type: "WRITE_OFF", itemId: r.id }) },
              ] : undefined}
              empty={<EmptyState icon={<PackageSearch />} title="Номенклатура пуста" description="Заведите сырьё, упаковку и готовую продукцию во вкладке «Номенклатура» или импортируйте из Excel." action={canEdit && <Button size="sm" asChild><Link href="/warehouse/items">Номенклатура</Link></Button>} />}
              columns={[
                { key: "name", header: "Позиция", sort: (r) => r.name, cell: (r) => (
                  <div className="min-w-0"><div className="truncate font-medium">{r.name}</div><div className="truncate text-xs text-muted-foreground">{ITEM_KIND_LABELS[r.kind]}{r.supplier ? ` · ${r.supplier.name}` : ""}</div></div>
                ) },
                { key: "qty", header: "Остаток", align: "right", sort: (r) => r.qty, cell: (r) => (
                  <span className="num">{formatQty(r.qty, r.unit)}{r.negative && <Pill tone="danger" className="ml-1.5">минус</Pill>}{r.belowMin && <Pill tone="warning" className="ml-1.5">мин. {formatQty(r.minQtyMilli)}</Pill>}</span>
                ) },
                { key: "cost", header: "Цена", align: "right", hideSm: true, sort: (r) => r.costKop, cell: (r) => <span className="num text-muted-foreground">{r.costKop === null ? "—" : `${formatRub(r.costKop)}/${r.unit}`}</span> },
                { key: "value", header: "Сумма", align: "right", sort: (r) => r.value, cell: (r) => <span className="num">{r.value === null ? "—" : formatRub(r.value)}</span> },
              ]}
            />
          </Section>
          {data.expiring.length > 0 && (
            <Section padded title="Истекает срок годности" description="Партии со сроком в ближайшие 7 дней или уже просроченные (по данным приходов).">
              <ul className="divide-y text-sm">
                {data.expiring.map((e) => (
                  <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span>{e.item.name} · {formatQty(e.qtyMilli, e.item.unit)} · {e.warehouse.name}{e.batchCode ? ` · партия ${e.batchCode}` : ""}</span>
                    <Pill tone={e.expiryDate < new Date().toISOString().slice(0, 10) ? "danger" : "warning"}>до {formatDate(e.expiryDate)}</Pill>
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </>
      )}
      <MovementDialog open={move !== null} onOpenChange={(o) => !o && setMove(null)} warehouses={warehouses} items={items} initial={move ?? {}} />
    </>
  );
}
