"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader, Pill, Section } from "@/components/kit/page";
import { DataTable } from "@/components/kit/data-table";
import { EntityFormDialog, type Field } from "@/components/kit/entity-form";
import { LEGAL_ENTITY_STATUS_LABELS, OUTLET_STATUS_LABELS, options } from "@/lib/labels";
import { formatDate } from "@/lib/dates";
import { api } from "@/lib/api-client";
import type { listLegalEntities, listOutlets } from "@/server/services/org";

type Entity = Awaited<ReturnType<typeof listLegalEntities>>[number];
type Outlet = Awaited<ReturnType<typeof listOutlets>>[number];

const entityFields: Field[] = [
  { name: "name", label: "Наименование", type: "text", required: true, wide: true, placeholder: "ООО «…»" },
  { name: "legalForm", label: "Форма", type: "text", required: true },
  { name: "status", label: "Статус", type: "select", options: options(LEGAL_ENTITY_STATUS_LABELS), required: true },
  { name: "inn", label: "ИНН", type: "text" },
  { name: "kpp", label: "КПП", type: "text" },
  { name: "ogrn", label: "ОГРН", type: "text" },
  { name: "legalAddress", label: "Юридический адрес", type: "text", wide: true },
];
const outletFields = (entities: { value: string; label: string }[]): Field[] => [
  { name: "name", label: "Название", type: "text", required: true, wide: true },
  { name: "legalEntityId", label: "Юрлицо", type: "select", options: entities, required: true },
  { name: "status", label: "Статус", type: "select", options: options(OUTLET_STATUS_LABELS), required: true },
  { name: "city", label: "Город", type: "text", required: true },
  { name: "openingDate", label: "Дата открытия", type: "date" },
  { name: "address", label: "Адрес", type: "text", wide: true },
];

export function CompanyView({ entities, outlets }: { entities: Entity[]; outlets: Outlet[] }) {
  const router = useRouter();
  const [form, setForm] = useState<{ title: string; fields: Field[]; initial: Record<string, unknown>; url: string; method: "POST" | "PATCH" } | null>(null);
  const entOpts = entities.map((e) => ({ value: e.id, label: e.name }));
  return (
    <>
      <PageHeader title="Компания и точки" description={<>Юрлица и торговые точки. Счета и статьи — в разделе <Link href="/finance/accounts" className="underline">Финансы</Link>.</>} />
      <Section title="Юридические лица" actions={<Button size="sm" variant="outline" onClick={() => setForm({ title: "Новое юрлицо", fields: entityFields, initial: { legalForm: "ООО", status: "PLANNED" }, url: "/legal-entities", method: "POST" })}><Plus /> Юрлицо</Button>}>
        <DataTable
          rows={entities}
          onRowClick={(e) => setForm({ title: "Юрлицо", fields: entityFields, initial: e, url: `/legal-entities/${e.id}`, method: "PATCH" })}
          columns={[
            { key: "name", header: "Наименование", cell: (e) => <span className="font-medium">{e.name}</span> },
            { key: "status", header: "Статус", cell: (e) => <Pill tone={e.status === "ACTIVE" ? "olive" : "neutral"}>{LEGAL_ENTITY_STATUS_LABELS[e.status]}</Pill> },
            { key: "inn", header: "ИНН", cell: (e) => <span className="num text-xs">{e.inn ?? "не указан"}</span> },
          ]}
        />
      </Section>
      <Section title="Торговые точки" className="mt-4" actions={<Button size="sm" variant="outline" onClick={() => setForm({ title: "Новая точка", fields: outletFields(entOpts), initial: { legalEntityId: entOpts[0]?.value, status: "PLANNED", city: "Санкт-Петербург" }, url: "/outlets", method: "POST" })}><Plus /> Точка</Button>}>
        <DataTable
          rows={outlets}
          onRowClick={(o) => setForm({ title: "Точка", fields: outletFields(entOpts), initial: o, url: `/outlets/${o.id}`, method: "PATCH" })}
          columns={[
            { key: "name", header: "Точка", cell: (o) => <div><div className="font-medium">{o.name}</div><div className="text-xs text-muted-foreground">{[o.city, o.address].filter(Boolean).join(", ")}</div></div> },
            { key: "status", header: "Статус", cell: (o) => <Pill tone={o.status === "OPEN" ? "olive" : "neutral"}>{OUTLET_STATUS_LABELS[o.status]}</Pill> },
            { key: "date", header: "Открытие", cell: (o) => <span className="num text-xs">{o.openingDate ? formatDate(o.openingDate) : "не определено"}</span> },
          ]}
        />
      </Section>
      {form && (
        <EntityFormDialog open onOpenChange={(o) => !o && setForm(null)} title={form.title} fields={form.fields} initial={form.initial}
          onSubmit={async (p) => { await api(form.method, form.url, form.method === "PATCH" ? { ...form.initial, ...p } : p); toast.success("Сохранено"); router.refresh(); }} />
      )}
    </>
  );
}
