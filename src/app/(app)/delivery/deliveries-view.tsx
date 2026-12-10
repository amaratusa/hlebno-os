"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Bike, MapPin, Phone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState, PageHeader, Pill, Section, type Tone } from "@/components/kit/page";
import { DataTable } from "@/components/kit/data-table";
import { EntityFormDialog } from "@/components/kit/entity-form";
import { ApiError, api } from "@/lib/api-client";
import { humanizeApiError } from "@/lib/validation-messages";
import { CashConfirm, cashPending } from "@/components/delivery/cash-confirm";
import { formatRub } from "@/lib/money";
import { formatDateTime } from "@/lib/dates";
import { DELIVERY_STATUS_LABELS, options, ORDER_PAYMENT_LABELS } from "@/lib/labels";
import { CarrierBadge, SourceBadge } from "@/components/delivery/source-badge";

type Opt = { value: string; label: string };
type St = keyof typeof DELIVERY_STATUS_LABELS;
interface Row {
  id: string; status: St; scheduledAt: string | null; deliveredAt: string | null; comment: string | null; courierId: string | null; courier: { name: string } | null;
  carrier?: "OWN" | "AGGREGATOR";
  tipConfirmedAt?: string | null;
  cashToCollectKop?: number | null; cashCollectedKop?: number | null; cashCollectedAt?: string | null;
  order: { id: string; number: number; address: string | null; dueAt: string | null; totalKop: number; paymentStatus: keyof typeof ORDER_PAYMENT_LABELS; comment: string | null; source?: string; zone: { name: string } | null; customer: { name: string; phone: string | null } | null };
}
const TONE: Record<St, Tone> = { PLANNED: "warning", ASSIGNED: "info", PICKED_UP: "info", IN_TRANSIT: "info", DELIVERED: "olive", FAILED: "danger", PROBLEM: "danger", CANCELLED: "neutral" };
const ACTIVE: St[] = ["PLANNED", "ASSIGNED", "PICKED_UP", "IN_TRANSIT", "PROBLEM"];

export function DeliveriesView({ rows, couriers, full, own }: { rows: Row[]; couriers: Opt[]; full: boolean; own: boolean }) {
  const router = useRouter();
  const [edit, setEdit] = useState<Row | null>(null);
  const [tipRow, setTipRow] = useState<Row | null>(null);
  const [cashRow, setCashRow] = useState<Row | null>(null);
  const quick = async (r: Row, status: St) => {
    try {
      await api("PATCH", `/deliveries/${r.id}`, { status, expectedStatus: r.status, courierId: r.courierId, scheduledAt: r.scheduledAt, comment: r.comment });
      toast.success(DELIVERY_STATUS_LABELS[status]);
      router.refresh();
    } catch (e) {
      const cash = e instanceof ApiError && (e.code === "cash_not_collected" || e.code === "cash_short");
      toast.error(humanizeApiError(e, "Ошибка"), cash ? { action: { label: "Принять наличные", onClick: () => setCashRow(r) } } : undefined);
      if (e instanceof ApiError && e.code === "delivery_status_changed") router.refresh();
    }
  };

  if (own) {
    const active = rows.filter((r) => ACTIVE.includes(r.status));
    return (
      <>
        <PageHeader title="Мои доставки" description="Отмечайте «в пути» и «доставлено» — заказ обновится автоматически." />
        {active.length === 0 ? <Section padded><EmptyState icon={<Bike />} title="Назначенных доставок нет" /></Section> : (
          <div className="grid gap-3 md:grid-cols-2">
            {active.map((r) => (
              <Section key={r.id} padded title={`Заказ №${r.order.number}`} actions={<Pill tone={TONE[r.status]}>{DELIVERY_STATUS_LABELS[r.status]}</Pill>}>
                <div className="space-y-1.5 text-sm">
                  <div className="flex gap-2"><MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" />{r.order.address ?? "—"}</div>
                  {r.order.customer && <div className="flex gap-2"><Phone className="mt-0.5 size-4 shrink-0 text-muted-foreground" />{r.order.customer.name}{r.order.customer.phone && <a className="text-olive" href={`tel:${r.order.customer.phone}`}>{r.order.customer.phone}</a>}</div>}
                  <div className="text-muted-foreground">{r.order.dueAt ? `К ${formatDateTime(r.order.dueAt)} · ` : ""}{formatRub(r.order.totalKop)} · {ORDER_PAYMENT_LABELS[r.order.paymentStatus]}</div>
                  {r.order.comment && <div className="text-muted-foreground">{r.order.comment}</div>}
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {r.status !== "IN_TRANSIT" && <Button size="sm" variant="outline" onClick={() => quick(r, "IN_TRANSIT")}>В пути</Button>}
                  <Button size="sm" onClick={() => quick(r, "DELIVERED")}>Доставлено</Button>
                  <Button size="sm" variant="ghost" onClick={() => quick(r, "FAILED")}>Не доставлено</Button>
                </div>
              </Section>
            ))}
          </div>
        )}
      </>
    );
  }

  return (
    <>
      <PageHeader title="Доставка" description="Доставки создаются из заказов с признаком «доставка». Назначьте курьера — он увидит доставку в своём кабинете." />
      <Section>
        <DataTable
          rows={rows}
          search={(r) => `${r.order.number} ${r.order.address ?? ""} ${r.order.customer?.name ?? ""} ${r.courier?.name ?? ""}`}
          searchPlaceholder="Заказ, адрес, клиент, курьер"
          filters={[
            { key: "st", label: "Статус", options: [{ value: "active", label: "Активные" }, ...options(DELIVERY_STATUS_LABELS)], get: (r) => r.status, match: (r, v) => (v === "active" ? ACTIVE.includes(r.status) : r.status === v) },
            { key: "c", label: "Курьер", options: couriers, get: (r) => r.courierId },
          ]}
          initialFilters={{ st: "active" }}
          onRowClick={full ? (r) => setEdit(r) : undefined}
          actions={full ? [
            { label: "Назначить / изменить", onSelect: (r) => setEdit(r) },
            { label: "В пути", hidden: (r) => r.status === "IN_TRANSIT" || !ACTIVE.includes(r.status), onSelect: (r) => quick(r, "IN_TRANSIT") },
            { label: "Доставлено", hidden: (r) => !ACTIVE.includes(r.status), onSelect: (r) => quick(r, "DELIVERED") },
            { label: "Принять наличные", hidden: (r) => !cashPending(r), onSelect: (r) => setCashRow(r) },
            { label: "Подтвердить чаевые", hidden: (r) => r.status !== "DELIVERED" || r.carrier === "AGGREGATOR" || !r.courierId || !!r.tipConfirmedAt, onSelect: (r) => setTipRow(r) },
          ] : undefined}
          empty={<EmptyState icon={<Bike />} title="Доставок нет" description="Создайте заказ с доставкой в разделе «Заказы»." action={<Button size="sm" variant="outline" asChild><Link href="/orders">Заказы</Link></Button>} />}
          columns={[
            { key: "n", header: "Заказ", sort: (r) => r.order.number, cell: (r) => <Link className="num font-medium hover:underline" href={`/orders/${r.order.id}`} onClick={(e) => e.stopPropagation()}>№{r.order.number}</Link> },
            { key: "when", header: "Когда", sort: (r) => r.scheduledAt ?? r.order.dueAt, cell: (r) => <span className="num">{r.scheduledAt ? formatDateTime(r.scheduledAt) : r.order.dueAt ? formatDateTime(r.order.dueAt) : "—"}</span> },
            { key: "addr", header: "Адрес", cell: (r) => <div className="min-w-0 max-w-[320px]"><div className="truncate">{r.order.address ?? "—"}</div><div className="truncate text-xs text-muted-foreground">{[r.order.zone?.name, r.order.customer?.name, r.order.customer?.phone].filter(Boolean).join(" · ")}</div></div> },
            { key: "src", header: "Канал", hideSm: true, cell: (r) => <div className="flex flex-wrap gap-1">{r.order.source && <SourceBadge source={r.order.source} />}<CarrierBadge carrier={r.carrier} /></div> },
            { key: "c", header: "Курьер", hideSm: true, cell: (r) => r.carrier === "AGGREGATOR" ? <span className="text-muted-foreground">курьер агрегатора</span> : (r.courier?.name ?? <span className="text-muted-foreground">не назначен</span>) },
            { key: "st", header: "Статус", cell: (r) => <div className="flex flex-wrap gap-1"><Pill tone={TONE[r.status]}>{DELIVERY_STATUS_LABELS[r.status]}</Pill>{cashPending(r) && <Pill tone="warning">Наличные {formatRub(Number(r.cashToCollectKop ?? 0))}</Pill>}</div> },
          ]}
        />
      </Section>
      <Dialog open={cashRow !== null} onOpenChange={(o) => !o && setCashRow(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{cashRow ? `Наличные по заказу №${cashRow.order.number}` : ""}</DialogTitle>
            <DialogDescription>Подтвердите сумму, которую курьер передал на точку.</DialogDescription>
          </DialogHeader>
          {cashRow && <CashConfirm compact deliveryId={cashRow.id} dueKop={Number(cashRow.cashToCollectKop ?? 0)} collectedKop={cashRow.cashCollectedAt ? cashRow.cashCollectedKop ?? null : null} onDone={() => { setCashRow(null); router.refresh(); }} />}
        </DialogContent>
      </Dialog>
      <EntityFormDialog
        open={tipRow !== null}
        onOpenChange={(open) => !open && setTipRow(null)}
        title={tipRow ? `Чаевые по заказу №${tipRow.order.number}` : ""}
        fields={[
          { name: "tipKop", label: "Уже полученная сумма", type: "money", required: true },
          { name: "confirmed", label: "Сверил факт получения. Эта запись не проводит оплату.", type: "checkbox", required: true, requiredMessage: "Отметьте, что чаевые получены" },
        ]}
        onSubmit={async (payload) => {
          await api("POST", `/deliveries/${tipRow!.id}/tip`, payload);
          toast.success("Чаевые подтверждены");
          router.refresh();
        }}
      />
      <EntityFormDialog
        open={edit !== null}
        onOpenChange={(o) => !o && setEdit(null)}
        title={edit ? `Доставка заказа №${edit.order.number}` : ""}
        fields={[
          { name: "courierId", label: "Курьер", type: "select", options: couriers, allowEmpty: true, emptyLabel: "Не назначен" },
          { name: "status", label: "Статус", type: "select", required: true, options: options(DELIVERY_STATUS_LABELS) },
          { name: "scheduledAt", label: "Плановое время", type: "datetime" },
          { name: "comment", label: "Комментарий", type: "text", wide: true },
        ]}
        initial={(edit ?? {}) as never}
        onSubmit={async (p) => { await api("PATCH", `/deliveries/${edit!.id}`, p); toast.success("Сохранено"); router.refresh(); }}
      />
    </>
  );
}
