"use client";

import { TicketPercent } from "lucide-react";
import { ResourceManager } from "@/components/kit/resource-manager";
import { Pill } from "@/components/kit/page";
import { formatBp, formatRub } from "@/lib/money";
import { formatDate } from "@/lib/dates";

type Opt = { value: string; label: string };
interface Row {
  id: string; code: string; campaignId: string | null; discountBp: number | null; discountKop: number | null; validFrom: string | null; validTo: string | null; maxUses: number | null;
  isActive: boolean; campaign: { name: string } | null; _count: { orders: number }; stats: { orders: number; revenueKop: number; discountKop: number } | null; [k: string]: unknown;
}

export function PromoView({ rows, campaigns, canEdit }: { rows: Row[]; campaigns: Opt[]; canEdit: boolean }) {
  const today = new Date().toISOString().slice(0, 10);
  return (
    <ResourceManager<Row>
      title="Промокоды"
      description="Скидка в процентах или в рублях (одно из двух), срок действия и лимит использований проверяются при создании заказа."
      apiPath="/promo-codes"
      entityLabel="Промокод"
      newLabel="Промокод"
      rows={rows}
      canEdit={canEdit}
      createInitial={{ isActive: true }}
      deleteHint="Промокод, использованный в заказах, лучше отключить, а не удалять."
      fields={[
        { name: "code", label: "Код", type: "text", required: true, placeholder: "ХЛЕБ10", hint: "Латиница или кириллица, цифры, _ и -" },
        { name: "campaignId", label: "Кампания", type: "select", options: campaigns, allowEmpty: true, emptyLabel: "Без кампании" },
        { name: "discountBp", label: "Скидка, %", type: "percent" },
        { name: "discountKop", label: "или скидка, ₽", type: "money" },
        { name: "validFrom", label: "Действует с", type: "date" },
        { name: "validTo", label: "Действует по", type: "date" },
        { name: "maxUses", label: "Лимит использований", type: "integer" },
        { name: "isActive", label: "Активен", type: "checkbox" },
      ]}
      search={(r) => `${r.code} ${r.campaign?.name ?? ""}`}
      empty={{ icon: <TicketPercent />, title: "Промокодов нет" }}
      columns={[
        { key: "code", header: "Код", sort: (r) => r.code, cell: (r) => <div><span className="num font-medium">{r.code}</span>{r.campaign && <div className="text-xs text-muted-foreground">{r.campaign.name}</div>}</div> },
        { key: "disc", header: "Скидка", align: "right", cell: (r) => <span className="num">{r.discountBp ? formatBp(r.discountBp) : r.discountKop ? formatRub(r.discountKop) : "—"}</span> },
        { key: "valid", header: "Срок", hideSm: true, cell: (r) => <span className="num text-muted-foreground">{r.validFrom ? formatDate(r.validFrom) : "…"} — {r.validTo ? formatDate(r.validTo) : "…"}</span> },
        { key: "uses", header: "Использований", align: "right", cell: (r) => <span className="num">{r._count.orders}{r.maxUses ? ` / ${r.maxUses}` : ""}</span> },
        { key: "rev", header: "Выручка", align: "right", hideSm: true, cell: (r) => <span className="num">{r.stats ? formatRub(r.stats.revenueKop) : "—"}</span> },
        { key: "st", header: "Статус", cell: (r) => !r.isActive ? <Pill>Отключён</Pill> : r.validTo && r.validTo < today ? <Pill tone="warning">Истёк</Pill> : <Pill tone="olive">Активен</Pill> },
      ]}
    />
  );
}
