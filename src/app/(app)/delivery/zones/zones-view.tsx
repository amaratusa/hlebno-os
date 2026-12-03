"use client";

import { Map as MapIcon } from "lucide-react";
import { ResourceManager } from "@/components/kit/resource-manager";
import { Pill } from "@/components/kit/page";
import { formatRub } from "@/lib/money";
import { DemoMap } from "@/components/delivery/demo-map";
import { isZoneGeometry, type ZoneGeometry } from "@/lib/delivery/geo";

interface Row {
  id: string; name: string; priceKop: number; minOrderKop: number | null; freeFromKop?: number | null;
  description: string | null; isActive: boolean; outletId?: string | null; geometry?: unknown;
  [k: string]: unknown;
}

export function ZonesView({ rows, canEdit, outlets }: { rows: Row[]; canEdit: boolean; outlets: { value: string; label: string }[] }) {
  return (
    <div className="space-y-4">
      <ResourceManager<Row>
        title="Зоны доставки"
        description="Стоимость, минимум и порог бесплатной доставки (порог можно оставить пустым и уточнить позже). Границы любой формы: круг (центр и радиус) или полигон на демо-карте."
        apiPath="/delivery-zones"
        entityLabel="Зона"
        newLabel="Зона"
        rows={rows}
        canEdit={canEdit}
        createInitial={{ isActive: true, priceKop: 0 }}
        fields={[
          { name: "name", label: "Название", type: "text", required: true, placeholder: "Например: Приморский район" },
          { name: "outletId", label: "Точка", type: "select", options: outlets, allowEmpty: true, emptyLabel: "Общая" },
          { name: "priceKop", label: "Стоимость доставки", type: "money", required: true },
          { name: "minOrderKop", label: "Минимальный заказ", type: "money" },
          { name: "freeFromKop", label: "Бесплатная доставка от", type: "money", hint: "Пусто — порог не задан, его можно уточнить позже" },
          { name: "circleLat", label: "Центр, широта", type: "number", hint: "Для круга на демо-карте" },
          { name: "circleLng", label: "Центр, долгота", type: "number" },
          { name: "radiusMeters", label: "Радиус, м", type: "integer" },
          { name: "description", label: "Границы / описание", type: "textarea", wide: true },
          { name: "isActive", label: "Активна", type: "checkbox" },
        ]}
        search={(r) => `${r.name} ${r.description ?? ""}`}
        empty={{ icon: <MapIcon />, title: "Зон доставки нет", description: "Добавьте зону, чтобы стоимость доставки подставлялась в заказ автоматически." }}
        columns={[
          { key: "name", header: "Зона", sort: (r) => r.name, cell: (r) => (
            <div className="min-w-0">
              <div className="font-medium">{r.name}</div>
              {r.description ? <div className="truncate text-xs text-muted-foreground">{r.description}</div> : null}
            </div>
          ) },
          { key: "price", header: "Доставка", align: "right", sort: (r) => r.priceKop, cell: (r) => <span className="num">{formatRub(r.priceKop)}</span> },
          { key: "min", header: "Мин. заказ", align: "right", cell: (r) => <span className="num">{r.minOrderKop === null ? "—" : formatRub(r.minOrderKop)}</span> },
          { key: "free", header: "Бесплатно от", align: "right", hideSm: true, cell: (r) => <span className="num">{r.freeFromKop == null ? "—" : formatRub(r.freeFromKop)}</span> },
          { key: "a", header: "Статус", cell: (r) => (r.isActive ? <Pill tone="olive">Активна</Pill> : <Pill>Отключена</Pill>) },
        ]}
      />
      {rows.some((r) => isZoneGeometry(r.geometry)) && (
        <div className="grid gap-3 md:grid-cols-2">
          {rows.filter((r) => isZoneGeometry(r.geometry)).map((r) => (
            <div key={r.id}>
              <div className="mb-1 text-sm font-medium">{r.name}</div>
              <DemoMap className="relative h-48 overflow-hidden rounded-xl border" geometry={r.geometry as ZoneGeometry} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
