"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ClipboardCheck, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader, Pill, Section } from "@/components/kit/page";
import { DataTable } from "@/components/kit/data-table";
import { EntityFormDialog } from "@/components/kit/entity-form";
import { api } from "@/lib/api-client";
import { formatDate, todayMsk } from "@/lib/dates";

type Opt = { value: string; label: string };
interface Row { id: string; date: string; status: "DRAFT" | "POSTED"; comment: string | null; warehouse: { name: string }; _count: { lines: number } }

export function StocktakesView({ rows, warehouses, canEdit }: { rows: Row[]; warehouses: Opt[]; canEdit: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const add = canEdit && warehouses.length > 0 && <Button size="sm" onClick={() => setOpen(true)}><Plus /> Инвентаризация</Button>;
  return (
    <>
      <PageHeader title="Инвентаризация" description="Фиксируем учётные остатки на дату, вносим факт, проводим — расхождения оформляются корректировками." actions={add} />
      <Section>
        <DataTable
          rows={rows}
          onRowClick={(r) => router.push(`/warehouse/stocktakes/${r.id}`)}
          empty={<EmptyState icon={<ClipboardCheck />} title="Инвентаризаций не было" description="Рекомендуется проводить ежемесячно и при смене ответственного." action={add} />}
          columns={[
            { key: "date", header: "Дата", sort: (r) => r.date, cell: (r) => <span className="num">{formatDate(r.date)}</span> },
            { key: "wh", header: "Склад", cell: (r) => r.warehouse.name },
            { key: "lines", header: "Позиций", align: "right", hideSm: true, cell: (r) => <span className="num">{r._count.lines}</span> },
            { key: "status", header: "Статус", cell: (r) => <Pill tone={r.status === "POSTED" ? "olive" : "warning"}>{r.status === "POSTED" ? "Проведена" : "Черновик"}</Pill> },
            { key: "comment", header: "Комментарий", hideSm: true, cell: (r) => <span className="text-muted-foreground">{r.comment ?? ""}</span> },
          ]}
        />
      </Section>
      <EntityFormDialog
        open={open}
        onOpenChange={setOpen}
        title="Новая инвентаризация"
        description="Учётные остатки зафиксируются на момент создания."
        fields={[
          { name: "warehouseId", label: "Склад", type: "select", required: true, options: warehouses },
          { name: "date", label: "Дата", type: "date", required: true },
          { name: "comment", label: "Комментарий", type: "text", wide: true },
        ]}
        initial={{ warehouseId: warehouses[0]?.value, date: todayMsk() }}
        onSubmit={async (p) => {
          const st = await api<{ id: string }>("POST", "/stocktakes", p);
          toast.success("Инвентаризация создана");
          router.push(`/warehouse/stocktakes/${st.id}`);
        }}
      />
    </>
  );
}
