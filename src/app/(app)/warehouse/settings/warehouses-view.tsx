"use client";

import { Warehouse } from "lucide-react";
import { ResourceManager } from "@/components/kit/resource-manager";
import { Pill } from "@/components/kit/page";

type Opt = { value: string; label: string };
interface Row { id: string; name: string; legalEntityId: string; outletId: string | null; comment: string | null; isArchived: boolean; outlet: { name: string } | null; [k: string]: unknown }

export function WarehousesView({ rows, entities, outlets }: { rows: Row[]; entities: Opt[]; outlets: Opt[] }) {
  const entityName = (id: string) => entities.find((e) => e.value === id)?.label ?? "—";
  return (
    <ResourceManager<Row>
      title="Склады"
      description="Места хранения: производство, точки продаж, холодильные камеры. Склад принадлежит юрлицу; перемещения возможны только внутри одного юрлица."
      apiPath="/warehouses"
      entityLabel="Склад"
      newLabel="Склад"
      rows={rows}
      canEdit
      createInitial={{ legalEntityId: entities[0]?.value }}
      deleteHint="Склад с движениями удалить нельзя — отправьте его в архив."
      fields={[
        { name: "name", label: "Название", type: "text", required: true, placeholder: "Например: Производство, склад сырья" },
        { name: "legalEntityId", label: "Юрлицо", type: "select", required: true, options: entities },
        { name: "outletId", label: "Точка", type: "select", options: outlets, allowEmpty: true, emptyLabel: "Не привязан к точке" },
        { name: "comment", label: "Комментарий", type: "text", wide: true },
        { name: "isArchived", label: "В архиве", type: "checkbox" },
      ]}
      search={(r) => r.name}
      empty={{ icon: <Warehouse />, title: "Складов нет", description: "Создайте первый склад, чтобы вести остатки сырья и продукции." }}
      columns={[
        { key: "name", header: "Склад", sort: (r) => r.name, cell: (r) => <span className="font-medium">{r.name}{r.isArchived && <Pill className="ml-1.5">архив</Pill>}</span> },
        { key: "entity", header: "Юрлицо", hideSm: true, cell: (r) => entityName(r.legalEntityId) },
        { key: "outlet", header: "Точка", cell: (r) => r.outlet?.name ?? <span className="text-muted-foreground">—</span> },
      ]}
    />
  );
}
