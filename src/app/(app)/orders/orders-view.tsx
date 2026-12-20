"use client";

import Link from "next/link";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Plus, Receipt } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, Metric, PageHeader, Pill, Section } from "@/components/kit/page";
import { DataTable } from "@/components/kit/data-table";
import { ExportMenu } from "@/components/kit/export-menu";
import { formatRub } from "@/lib/money";
import { formatDateTime } from "@/lib/dates";
import { options, ORDER_PAYMENT_LABELS, ORDER_SOURCE_LABELS, ORDER_STATUS_LABELS } from "@/lib/labels";
import { ORDER_TONE } from "./shared";
import { CarrierBadge, SourceBadge } from "@/components/delivery/source-badge";
import { DueTimeBadge } from "@/components/orders/due-time-badge";

interface Row {
  id: string; number: number; status: keyof typeof ORDER_STATUS_LABELS; source: keyof typeof ORDER_SOURCE_LABELS; paymentStatus: keyof typeof ORDER_PAYMENT_LABELS;
  dueAt: string | null; createdAt: string; isDelivery: boolean; address: string | null; totalKop: number; prepaidKop?: number; externalId: string | null;
  customer: { name: string; phone: string | null } | null; outlet: { name: string } | null; lines: { name: string }[];
  delivery?: { carrier?: string; status?: string } | null;
}
const OPEN = ["NEW", "CONFIRMED", "IN_PRODUCTION", "READY", "DELIVERING"];

export function OrdersView({ rows, canEdit }: { rows: Row[]; canEdit: boolean }) {
  const router = useRouter();
  useEffect(() => { const t = setInterval(() => router.refresh(), 8000); return () => clearInterval(t); }, [router]);
  const open = rows.filter((r) => OPEN.includes(r.status));
  const add = canEdit && <Button size="sm" asChild><Link href="/orders/new"><Plus /> Заказ</Link></Button>;
  return (
    <>
      <PageHeader title="Заказы" description="Единая лента: сайт, телефон, точка, Яндекс Еда и Купер. Значок канала показывает источник. Список обновляется сам." actions={<><ExportMenu kind="orders" />{add}</>} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Metric label="Новых" value={String(rows.filter((r) => r.status === "NEW").length)} tone={rows.some((r) => r.status === "NEW") ? "warning" : "default"} />
        <Metric label="В работе" value={String(open.length)} />
        <Metric label="Сумма открытых" value={formatRub(open.reduce((s, r) => s + r.totalKop, 0))} />
        <Metric label="Не оплачено (открытые)" value={String(open.filter((r) => r.paymentStatus === "UNPAID").length)} />
      </div>
      <Section>
        <DataTable
          rows={rows}
          onRowClick={(r) => router.push(`/orders/${r.id}`)}
          search={(r) => `${r.number} ${r.customer?.name ?? ""} ${r.customer?.phone ?? ""} ${r.address ?? ""} ${r.externalId ?? ""}`}
          searchPlaceholder="Номер, клиент, телефон, адрес"
          filters={[
            { key: "st", label: "Статус", options: [{ value: "open", label: "Открытые" }, ...options(ORDER_STATUS_LABELS)], get: (r) => r.status, match: (r, v) => (v === "open" ? OPEN.includes(r.status) : r.status === v) },
            { key: "src", label: "Источник", options: options(ORDER_SOURCE_LABELS), get: (r) => r.source },
            { key: "pay", label: "Оплата", options: options(ORDER_PAYMENT_LABELS), get: (r) => r.paymentStatus },
          ]}
          empty={<EmptyState icon={<Receipt />} title="Заказов нет" description="Создайте заказ вручную. Заказы с сайта появятся здесь после подключения API сайта (ключ SITE_API_KEY)." action={add} />}
          columns={[
            { key: "n", header: "№", sort: (r) => r.number, cell: (r) => <span className="num font-medium">{r.number}</span> },
            { key: "due", header: "К сроку", sort: (r) => r.dueAt ?? r.createdAt, cell: (r) => r.dueAt ? <DueTimeBadge dueAt={r.dueAt} status={r.status} isDelivery={r.isDelivery} variant="compact" /> : <span className="text-muted-foreground">Сразу</span> },
            { key: "c", header: "Клиент / позиции", cell: (r) => (
              <div className="min-w-0 max-w-[340px]"><div className="truncate">{r.customer?.name ?? "Без клиента"}{r.isDelivery && <Pill tone="info" className="ml-1.5">доставка</Pill>}</div><div className="truncate text-xs text-muted-foreground">{r.lines.map((l) => l.name).join(", ")}</div></div>
            ) },
            { key: "src", header: "Канал", hideSm: true, cell: (r) => <div className="flex flex-wrap gap-1"><SourceBadge source={r.source} />{r.isDelivery && <CarrierBadge carrier={r.delivery?.carrier ?? "OWN"} />}</div> },
            { key: "sum", header: "Сумма", align: "right", sort: (r) => r.totalKop, cell: (r) => <span className="num">{formatRub(r.totalKop)}{r.paymentStatus === "PAID" && <span className="ml-1 text-xs text-olive">✓</span>}{r.paymentStatus === "PARTIAL" && <span className="block text-xs text-warning">внесено {formatRub(r.prepaidKop ?? 0)}</span>}</span> },
            { key: "st", header: "Статус", cell: (r) => <Pill tone={ORDER_TONE[r.status]}>{ORDER_STATUS_LABELS[r.status]}</Pill> },
          ]}
        />
      </Section>
    </>
  );
}
