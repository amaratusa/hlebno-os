"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Plus, Scale, Truck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader, Pill, Section } from "@/components/kit/page";
import { DataTable } from "@/components/kit/data-table";
import { EntityFormDialog } from "@/components/kit/entity-form";
import { SUPPLIER_STATUS_LABELS, options } from "@/lib/labels";
import { api } from "@/lib/api-client";
import type { listSuppliers } from "@/server/services/suppliers";
import { supplierFields } from "./fields";

type Supplier = Awaited<ReturnType<typeof listSuppliers>>[number];
const TONE = { PROSPECT: "info", ACTIVE: "olive", ARCHIVED: "neutral" } as const;

export function SuppliersView({ suppliers, canEdit }: { suppliers: Supplier[]; canEdit: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <PageHeader
        title="Поставщики"
        description="Контакты, условия, прайсы и история закупок."
        actions={
          <>
            <Button size="sm" variant="outline" asChild><Link href="/suppliers/compare"><Scale /> Сравнение цен</Link></Button>
            {canEdit && <Button size="sm" onClick={() => setOpen(true)}><Plus /> Поставщик</Button>}
          </>
        }
      />
      <Section>
        <DataTable
          rows={suppliers}
          onRowClick={(s) => router.push(`/suppliers/${s.id}`)}
          search={(s) => `${s.name} ${s.inn ?? ""} ${s.assortment ?? ""} ${s.contacts.map((c) => c.name).join(" ")}`}
          searchPlaceholder="Название, ИНН, ассортимент"
          filters={[{ key: "status", label: "Статус", options: options(SUPPLIER_STATUS_LABELS), get: (s) => s.status }]}
          initialFilters={{}}
          empty={<EmptyState icon={<Truck />} title="Поставщиков пока нет" description="Добавьте поставщиков муки, молочной продукции, упаковки и оборудования." action={canEdit && <Button size="sm" onClick={() => setOpen(true)}><Plus /> Добавить</Button>} />}
          columns={[
            { key: "name", header: "Поставщик", sort: (s) => s.name, cell: (s) => <div><Link href={`/suppliers/${s.id}`} className="font-medium hover:underline">{s.name}</Link>{s.assortment && <div className="line-clamp-1 text-xs text-muted-foreground">{s.assortment}</div>}</div> },
            { key: "status", header: "Статус", sort: (s) => s.status, cell: (s) => <Pill tone={TONE[s.status]}>{SUPPLIER_STATUS_LABELS[s.status]}</Pill> },
            { key: "contact", header: "Контакт", hideSm: true, cell: (s) => <span className="text-xs">{s.contacts[0]?.name ?? s.phone ?? s.email ?? "—"}</span> },
            { key: "terms", header: "Оплата", hideSm: true, cell: (s) => <span className="text-xs">{s.paymentTerms ?? "—"}</span> },
            { key: "prices", header: "Цен", align: "right", hideSm: true, cell: (s) => s._count.prices },
          ]}
        />
      </Section>
      <EntityFormDialog
        open={open}
        onOpenChange={setOpen}
        title="Новый поставщик"
        fields={supplierFields}
        initial={{ status: "PROSPECT" }}
        onSubmit={async (payload) => {
          const s = await api<{ id: string }>("POST", "/suppliers", payload);
          toast.success("Поставщик добавлен");
          router.push(`/suppliers/${s.id}`);
        }}
      />
    </>
  );
}
