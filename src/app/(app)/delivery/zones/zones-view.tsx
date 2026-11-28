"use client";

import { Map as MapIcon } from "lucide-react";
import { ResourceManager } from "@/components/kit/resource-manager";
import { Pill } from "@/components/kit/page";
import { formatRub } from "@/lib/money";

interface Row { id: string; name: string; priceKop: number; minOrderKop: number | null; freeFromKop?: number | null; description: string | null; isActive: boolean; [k: string]: unknown }

export function ZonesView({ rows, canEdit }: { rows: Row[]; canEdit: boolean }) {
  return (
    <ResourceManager<Row>
      title="Зоны доставки"
      description="Стоимость и минимальная сумма заказа по зонам. Используются в заказах и в API сайта."
      apiPath="/delivery-zones"
      entityLabel="Зона"
      newLabel="Зона"
      rows={rows}
      canEdit={canEdit}
      createInitial={{ isActive: true, priceKop: 0 }}
      fields={[
        { name: "name", label: "Название", type: "text", required: true, placeholder: "Например: Приморский район" },
        { name: "priceKop", label: "Стоимость доставки", type: "money", required: true },
        { name: "minOrderKop", label: "Минимальный заказ", type: "money" },
        { name: "freeFromKop", label: "Бесплатная доставка от", type: "money", hint: "Например 3 000 ₽. Пусто — доставка всегда платная" },
        { name: "description", label: "Границы / описание", type: "textarea", wide: true },
        { name: "isActive", label: "Активна", type: "checkbox" },
      ]}
      search={(r) => `${r.name} ${r.description ?? ""}`}
      empty={{ icon: <MapIcon />, title: "Зон доставки нет", description: "Добавьте зону, чтобы стоимость доставки подставлялась в заказ автоматически." }}
      columns={[
        { key: "name", header: "Зона", sort: (r) => r.name, cell: (r) => <div className="min-w-0"><div className="font-medium">{r.name}</div>{r.description && <div className="truncate text-xs text-muted-foreground">{r.description}</div>}</div> },
        { key: "price", header: "Доставка", align: "right", sort: (r) => r.priceKop, cell: (r) => <span className="num">{formatRub(r.priceKop)}</span> },
        { key: "min", header: "Мин. заказ", align: "right", cell: (r) => <span className="num">{r.minOrderKop === null ? "—" : formatRub(r.minOrderKop)}</span> },
        { key: "free", header: "Бесплатно от", align: "right", hideSm: true, cell: (r) => <span className="num">{r.freeFromKop == null ? "—" : formatRub(r.freeFromKop)}</span> },
        { key: "a", header: "Статус", cell: (r) => (r.isActive ? <Pill tone="olive">Активна</Pill> : <Pill>Отключена</Pill>) },
      ]}
    />
  );
}
