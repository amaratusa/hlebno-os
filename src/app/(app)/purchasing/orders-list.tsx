"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus, ShoppingCart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader, Pill, Section } from "@/components/kit/page";
import { DataTable } from "@/components/kit/data-table";
import { ExportMenu } from "@/components/kit/export-menu";
import { formatRub } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import { options, PURCHASE_STATUS_LABELS } from "@/lib/labels";
import { PO_TONE } from "./labels";

type Opt = { value: string; label: string };
interface Row { id: string; number: number; date: string; expectedDate: string | null; status: keyof typeof PURCHASE_STATUS_LABELS; supplierId: string; supplier: { name: string }; warehouse: { name: string }; totalKop: number; lines: unknown[] }

export function OrdersList({ rows, suppliers, canEdit }: { rows: Row[]; suppliers: Opt[]; canEdit: boolean }) {
  const router = useRouter();
  const add = canEdit && <Button size="sm" asChild><Link href="/purchasing/new"><Plus /> Заявка</Link></Button>;
  return (
    <>
      <PageHeader title="Закупки" description="Заявки поставщикам: черновик → подтверждение → отправлена → приёмка на склад. Система ничего не отправляет поставщикам сама." actions={<><ExportMenu kind="purchases" />{add}</>} />
      <Section>
        <DataTable
          rows={rows}
          onRowClick={(r) => router.push(`/purchasing/${r.id}`)}
          search={(r) => `${r.number} ${r.supplier.name}`}
          searchPlaceholder="Номер или поставщик"
          filters={[
            { key: "st", label: "Статус", options: options(PURCHASE_STATUS_LABELS), get: (r) => r.status },
            { key: "sup", label: "Поставщик", options: suppliers, get: (r) => r.supplierId },
          ]}
          empty={<EmptyState icon={<ShoppingCart />} title="Заявок нет" description="Создайте заявку вручную или из рекомендаций по плану производства и минимальным остаткам." action={add} />}
          columns={[
            { key: "n", header: "№", sort: (r) => r.number, cell: (r) => <span className="num font-medium">{r.number}</span> },
            { key: "date", header: "Дата", sort: (r) => r.date, cell: (r) => <span className="num">{formatDate(r.date)}</span> },
            { key: "sup", header: "Поставщик", sort: (r) => r.supplier.name, cell: (r) => <div className="min-w-0"><div className="truncate">{r.supplier.name}</div><div className="truncate text-xs text-muted-foreground">{r.warehouse.name} · позиций: {r.lines.length}</div></div> },
            { key: "exp", header: "Поставка", hideSm: true, cell: (r) => <span className="num text-muted-foreground">{r.expectedDate ? formatDate(r.expectedDate) : "—"}</span> },
            { key: "sum", header: "Сумма", align: "right", sort: (r) => r.totalKop, cell: (r) => <span className="num">{formatRub(r.totalKop)}</span> },
            { key: "st", header: "Статус", cell: (r) => <Pill tone={PO_TONE[r.status]}>{PURCHASE_STATUS_LABELS[r.status]}</Pill> },
          ]}
        />
      </Section>
    </>
  );
}
