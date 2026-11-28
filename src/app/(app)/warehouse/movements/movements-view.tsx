"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowRightLeft, History } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState, PageHeader, Pill, Section } from "@/components/kit/page";
import { DataTable } from "@/components/kit/data-table";
import { useConfirm } from "@/components/kit/confirm";
import { api } from "@/lib/api-client";
import { formatRub } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import { formatQtyHuman, MOVEMENT_TYPE_LABELS, options } from "@/lib/labels";
import { MovementDialog } from "../movement-dialog";

type Opt = { value: string; label: string };
type T = keyof typeof MOVEMENT_TYPE_LABELS;
interface Row {
  id: string; date: string; type: T; qtyMilli: number; unitCostKop: number | null; batchCode: string | null; expiryDate: string | null; reason: string | null;
  purchaseOrderId: string | null; productionTaskId: string | null; stocktakeId: string | null; posReceiptId: string | null; warehouseId: string;
  posReceipt: { id: string; number: number; type: "SALE" | "REFUND"; shift: { number: number } } | null;
  item: { name: string; unit: string }; warehouse: { name: string }; toWarehouse: { name: string } | null;
}
const IN: T[] = ["RECEIPT", "PRODUCTION_IN", "SALE_RETURN"];

interface Consumption { date: string; items: { itemId: string; name: string; unit: string; qtyMilli: number; costKop: number | null }[]; totalCostKop: number }

/** Сводка расхода сырья по продажам за день (списание по техкарте минус возвраты). */
function ConsumptionSummary({ data }: { data: Consumption }) {
  const router = useRouter();
  return (
    <Section padded title="Расход сырья по продажам за день" description="Списание по техкарте при продаже за вычетом возвратов покупателей. Себестоимость — по учётным ценам на момент продажи."
      actions={<Input type="date" aria-label="День" className="h-8 w-40" value={data.date} onChange={(e) => e.target.value && router.push(`/warehouse/movements?date=${e.target.value}`)} />}>
      {data.items.length ? (
        <>
          <ul className="divide-y text-sm">
            {data.items.map((c) => (
              <li key={c.itemId} className="flex items-center justify-between gap-3 py-1.5">
                <span className="min-w-0 truncate">{c.name}</span>
                <span className="num shrink-0">{formatQtyHuman(c.qtyMilli, c.unit)}<span className="ml-2 text-muted-foreground">{c.costKop === null ? "" : formatRub(c.costKop)}</span></span>
              </li>
            ))}
          </ul>
          <div className="mt-2 flex justify-between border-t pt-2 text-sm font-semibold"><span>Себестоимость списанного</span><span className="num">{formatRub(data.totalCostKop)}</span></div>
        </>
      ) : <p className="text-sm text-muted-foreground">В этот день продаж по техкарте не было.</p>}
    </Section>
  );
}

export function MovementsView({ rows, warehouses, items, consumption, canEdit }: { rows: Row[]; warehouses: Opt[]; items: Opt[]; consumption: Consumption; canEdit: boolean }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  return (
    <>
      <PageHeader title="Движения по складу" description="Журнал всех операций. Движения, созданные заявкой, выпуском или инвентаризацией, отменяются через исходный документ."
        actions={canEdit && warehouses.length > 0 && <Button size="sm" onClick={() => setOpen(true)}><ArrowRightLeft /> Операция</Button>} />
      <div className="mb-4"><ConsumptionSummary data={consumption} /></div>
      <Section>
        <DataTable
          rows={rows}
          search={(r) => `${r.item.name} ${r.reason ?? ""} ${r.batchCode ?? ""}`}
          searchPlaceholder="Позиция, причина, партия"
          filters={[
            { key: "type", label: "Операция", options: options(MOVEMENT_TYPE_LABELS), get: (r) => r.type },
            { key: "wh", label: "Склад", options: warehouses, get: (r) => r.warehouseId },
          ]}
          actions={canEdit ? [{
            label: "Отменить операцию", destructive: true,
            hidden: (r) => !!(r.purchaseOrderId || r.productionTaskId || r.stocktakeId || r.posReceiptId),
            onSelect: async (r) => {
              if (!(await confirm({ title: "Отменить операцию?", description: "Остатки будут пересчитаны.", confirmLabel: "Отменить операцию", destructive: true }))) return;
              try { await api("DELETE", `/stock/movements/${r.id}`); toast.success("Операция отменена"); router.refresh(); } catch (e) { toast.error(e instanceof Error ? e.message : "Ошибка"); }
            },
          }] : undefined}
          initialSort={{ key: "date", dir: "desc" }}
          empty={<EmptyState icon={<History />} title="Движений пока нет" description="Оформите первый приход сырья — вручную или приёмкой по заявке поставщику." />}
          columns={[
            { key: "date", header: "Дата", sort: (r) => r.date, cell: (r) => <span className="num">{formatDate(r.date)}</span> },
            { key: "type", header: "Операция", cell: (r) => <Pill tone={IN.includes(r.type) ? "olive" : r.type === "WRITE_OFF" ? "danger" : r.type === "ADJUSTMENT" ? "warning" : r.type === "SALE_CONSUMPTION" ? "info" : "neutral"}>{MOVEMENT_TYPE_LABELS[r.type]}</Pill> },
            { key: "item", header: "Позиция", sort: (r) => r.item.name, cell: (r) => (
              <div className="min-w-0"><div className="truncate">{r.item.name}</div><div className="truncate text-xs text-muted-foreground">{r.warehouse.name}{r.toWarehouse ? ` → ${r.toWarehouse.name}` : ""}{r.reason ? ` · ${r.reason}` : ""}</div>{r.posReceipt && <div className="text-xs text-olive">Чек кассы {r.posReceipt.shift.number}-{r.posReceipt.number}{r.posReceipt.type === "REFUND" ? " (возврат)" : ""}</div>}</div>
            ) },
            { key: "qty", header: "Кол-во", align: "right", sort: (r) => r.qtyMilli, cell: (r) => {
              const sign = IN.includes(r.type) || (r.type === "ADJUSTMENT" && r.qtyMilli > 0) ? "+" : r.type === "TRANSFER" ? "" : "−";
              return <span className="num">{sign}{formatQtyHuman(Math.abs(r.qtyMilli), r.item.unit)}</span>;
            } },
            { key: "price", header: "Цена", align: "right", hideSm: true, cell: (r) => <span className="num text-muted-foreground">{r.unitCostKop === null ? "—" : formatRub(r.unitCostKop)}</span> },
            { key: "exp", header: "Годен до", hideSm: true, cell: (r) => <span className="num text-muted-foreground">{r.expiryDate ? formatDate(r.expiryDate) : "—"}</span> },
          ]}
        />
      </Section>
      <MovementDialog open={open} onOpenChange={setOpen} warehouses={warehouses} items={items} />
    </>
  );
}
