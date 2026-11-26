"use client";

import { Megaphone } from "lucide-react";
import { ResourceManager } from "@/components/kit/resource-manager";
import { Pill, type Tone } from "@/components/kit/page";
import { formatRub } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import { CAMPAIGN_STATUS_LABELS, options } from "@/lib/labels";

type St = keyof typeof CAMPAIGN_STATUS_LABELS;
interface Row {
  id: string; name: string; channel: string; status: St; startDate: string; endDate: string | null; budgetKop: number | null; spentKop: number; goal: string | null;
  promoCodes: { code: string }[]; stats: { orders: number; revenueKop: number; discountKop: number } | null; [k: string]: unknown;
}
const TONE: Record<St, Tone> = { PLANNED: "neutral", ACTIVE: "olive", DONE: "info", CANCELLED: "danger" };
const CHANNELS = ["Instagram", "ВКонтакте", "Telegram", "Яндекс Карты / 2ГИС", "Листовки", "Наружная реклама", "Блогеры", "Email", "Сарафанное радио", "Другое"];

export function CampaignsView({ rows, canEdit }: { rows: Row[]; canEdit: boolean }) {
  return (
    <ResourceManager<Row>
      title="Маркетинг"
      description="Кампании по каналам: бюджет, расход и результат по привязанным промокодам (заказы, выручка, скидки). Рассылки — только клиентам с согласием."
      apiPath="/campaigns"
      entityLabel="Кампания"
      newLabel="Кампания"
      rows={rows}
      canEdit={canEdit}
      createInitial={{ status: "PLANNED", spentKop: 0, startDate: new Date().toISOString().slice(0, 10) }}
      fields={[
        { name: "name", label: "Название", type: "text", required: true, wide: true },
        { name: "channel", label: "Канал", type: "select", required: true, options: CHANNELS.map((c) => ({ value: c, label: c })) },
        { name: "status", label: "Статус", type: "select", required: true, options: options(CAMPAIGN_STATUS_LABELS) },
        { name: "startDate", label: "Начало", type: "date", required: true },
        { name: "endDate", label: "Окончание", type: "date" },
        { name: "budgetKop", label: "Бюджет", type: "money" },
        { name: "spentKop", label: "Потрачено", type: "money" },
        { name: "goal", label: "Цель и KPI", type: "text", wide: true },
        { name: "notes", label: "Заметки", type: "textarea", wide: true },
      ]}
      search={(r) => `${r.name} ${r.channel}`}
      filters={[{ key: "st", label: "Статус", options: options(CAMPAIGN_STATUS_LABELS), get: (r) => r.status }]}
      empty={{ icon: <Megaphone />, title: "Кампаний нет", description: "Заведите кампанию и привяжите к ней промокод, чтобы видеть её эффективность." }}
      columns={[
        { key: "name", header: "Кампания", sort: (r) => r.name, cell: (r) => (
          <div className="min-w-0"><div className="truncate font-medium">{r.name}</div><div className="truncate text-xs text-muted-foreground">{r.channel} · {formatDate(r.startDate)}{r.endDate ? ` — ${formatDate(r.endDate)}` : ""}{r.promoCodes.length ? ` · ${r.promoCodes.map((p) => p.code).join(", ")}` : ""}</div></div>
        ) },
        { key: "st", header: "Статус", cell: (r) => <Pill tone={TONE[r.status]}>{CAMPAIGN_STATUS_LABELS[r.status]}</Pill> },
        { key: "budget", header: "Расход / бюджет", align: "right", hideSm: true, cell: (r) => <span className="num">{formatRub(r.spentKop)}<span className="text-muted-foreground"> / {r.budgetKop === null ? "—" : formatRub(r.budgetKop)}</span></span> },
        { key: "orders", header: "Заказов", align: "right", cell: (r) => <span className="num">{r.stats?.orders ?? 0}</span> },
        { key: "rev", header: "Выручка", align: "right", sort: (r) => r.stats?.revenueKop ?? 0, cell: (r) => <span className="num">{r.stats ? formatRub(r.stats.revenueKop) : "—"}</span> },
        { key: "roi", header: "Выручка на 1 ₽", align: "right", hideSm: true, cell: (r) => <span className="num">{r.stats && r.spentKop > 0 ? (r.stats.revenueKop / r.spentKop).toFixed(1) : "—"}</span> },
      ]}
    />
  );
}
