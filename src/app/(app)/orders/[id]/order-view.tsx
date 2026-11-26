"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeft, Ban, Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader, Pill, Section } from "@/components/kit/page";
import { useConfirm } from "@/components/kit/confirm";
import { api } from "@/lib/api-client";
import { formatRub } from "@/lib/money";
import { formatDateTime } from "@/lib/dates";
import { DELIVERY_STATUS_LABELS, formatQty, ORDER_PAYMENT_LABELS, ORDER_SOURCE_LABELS, ORDER_STATUS_LABELS } from "@/lib/labels";
import { OrderForm, type OrderOpts } from "../order-form";
import { NEXT, ORDER_TONE } from "../shared";

interface Order {
  id: string; number: number; status: keyof typeof ORDER_STATUS_LABELS; source: keyof typeof ORDER_SOURCE_LABELS; paymentStatus: keyof typeof ORDER_PAYMENT_LABELS;
  legalEntityId: string; outletId: string | null; customerId: string | null; dueAt: string | null; createdAt: string; isDelivery: boolean; address: string | null; zoneId: string | null;
  deliveryFeeKop: number; discountKop: number; totalKop: number; comment: string | null; externalId: string | null;
  customer: { id: string; name: string; phone: string | null } | null; outlet: { name: string } | null; zone: { name: string } | null; promoCode: { code: string } | null;
  lines: { id: string; productId: string | null; name: string; qtyMilli: number; priceKop: number; amountKop: number }[];
  delivery: { status: keyof typeof DELIVERY_STATUS_LABELS; scheduledAt: string | null; deliveredAt: string | null; courier: { name: string } | null } | null;
}

export function OrderView({ order: o, opts, canEdit }: { order: Order; opts: OrderOpts | null; canEdit: boolean }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [edit, setEdit] = useState(false);
  const closed = o.status === "DONE" || o.status === "CANCELLED";
  const setStatus = async (status: string, msg: string) => {
    try { await api("POST", `/orders/${o.id}/status`, { status }); toast.success(msg); router.refresh(); } catch (e) { toast.error(e instanceof Error ? e.message : "Ошибка"); }
  };
  const subtotal = o.lines.reduce((s, l) => s + l.amountKop, 0);

  return (
    <>
      <Link href="/orders" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> Заказы</Link>
      <PageHeader
        title={`Заказ №${o.number}`}
        eyebrow={<div className="flex gap-1"><Pill tone={ORDER_TONE[o.status]}>{ORDER_STATUS_LABELS[o.status]}</Pill><Pill tone={o.paymentStatus === "PAID" ? "olive" : "neutral"}>{ORDER_PAYMENT_LABELS[o.paymentStatus]}</Pill></div>}
        description={`${ORDER_SOURCE_LABELS[o.source]}${o.externalId ? ` · №${o.externalId} на сайте` : ""} · создан ${formatDateTime(o.createdAt)}${o.dueAt ? ` · к ${formatDateTime(o.dueAt)}` : ""}`}
        actions={canEdit && !edit && (
          <>
            {NEXT[o.status]?.filter((n) => n.to !== "DELIVERING" || o.isDelivery).map((n) => <Button key={n.to} size="sm" onClick={() => setStatus(n.to, `Статус: ${ORDER_STATUS_LABELS[n.to as keyof typeof ORDER_STATUS_LABELS]}`)}>{n.label}</Button>)}
            {!closed && <Button size="sm" variant="outline" onClick={() => setEdit(true)}><Pencil /> Изменить</Button>}
            {!closed && <Button size="sm" variant="ghost" onClick={async () => { if (await confirm({ title: "Отменить заказ?", confirmLabel: "Отменить заказ", destructive: true })) setStatus("CANCELLED", "Заказ отменён"); }}><Ban /> Отменить</Button>}
            {(o.status === "NEW" || o.status === "CANCELLED") && <Button size="sm" variant="ghost" onClick={async () => {
              if (!(await confirm({ title: "Удалить заказ?", confirmLabel: "Удалить", destructive: true }))) return;
              await api("DELETE", `/orders/${o.id}`); toast.success("Заказ удалён"); router.push("/orders");
            }}><Trash2 /> Удалить</Button>}
          </>
        )}
      />
      {edit && opts ? (
        <OrderForm initial={o} opts={opts} onDone={() => setEdit(false)} />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
          <Section title="Состав заказа">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-xs text-muted-foreground"><tr className="border-b"><th className="px-3 py-2 text-left font-medium">Позиция</th><th className="px-3 py-2 text-right font-medium">Кол-во</th><th className="px-3 py-2 text-right font-medium">Цена</th><th className="px-3 py-2 text-right font-medium">Сумма</th></tr></thead>
                <tbody>
                  {o.lines.map((l) => (
                    <tr key={l.id} className="border-b"><td className="px-3 py-2">{l.name}</td><td className="num px-3 py-2 text-right">{formatQty(l.qtyMilli)}</td><td className="num px-3 py-2 text-right">{formatRub(l.priceKop)}</td><td className="num px-3 py-2 text-right">{formatRub(l.amountKop)}</td></tr>
                  ))}
                  <tr className="text-muted-foreground"><td className="px-3 py-1.5" colSpan={3}>Товары</td><td className="num px-3 py-1.5 text-right">{formatRub(subtotal)}</td></tr>
                  {o.discountKop > 0 && <tr className="text-muted-foreground"><td className="px-3 py-1.5" colSpan={3}>Скидка{o.promoCode ? ` (промокод ${o.promoCode.code})` : ""}</td><td className="num px-3 py-1.5 text-right">−{formatRub(o.discountKop)}</td></tr>}
                  {o.deliveryFeeKop > 0 && <tr className="text-muted-foreground"><td className="px-3 py-1.5" colSpan={3}>Доставка</td><td className="num px-3 py-1.5 text-right">{formatRub(o.deliveryFeeKop)}</td></tr>}
                  <tr className="font-medium"><td className="px-3 py-2" colSpan={3}>Итого</td><td className="num px-3 py-2 text-right">{formatRub(o.totalKop)}</td></tr>
                </tbody>
              </table>
            </div>
          </Section>
          <div className="space-y-4">
            <Section padded title="Клиент">
              {o.customer ? (
                <div className="text-sm"><Link className="font-medium hover:underline" href={`/customers?q=${encodeURIComponent(o.customer.name)}`}>{o.customer.name}</Link>{o.customer.phone && <div className="text-muted-foreground">{o.customer.phone}</div>}</div>
              ) : <p className="text-sm text-muted-foreground">Без карточки клиента</p>}
              {o.outlet && <p className="mt-2 text-sm text-muted-foreground">Точка: {o.outlet.name}</p>}
              {o.comment && <p className="mt-3 border-t pt-3 text-sm">{o.comment}</p>}
            </Section>
            {o.isDelivery && (
              <Section padded title="Доставка" actions={o.delivery && <Pill tone={o.delivery.status === "DELIVERED" ? "olive" : o.delivery.status === "FAILED" ? "danger" : "info"}>{DELIVERY_STATUS_LABELS[o.delivery.status]}</Pill>}>
                <div className="space-y-1 text-sm">
                  <div>{o.address}</div>
                  {o.zone && <div className="text-muted-foreground">Зона: {o.zone.name}</div>}
                  {o.delivery?.courier && <div className="text-muted-foreground">Курьер: {o.delivery.courier.name}</div>}
                  {o.delivery?.deliveredAt && <div className="text-muted-foreground">Доставлено: {formatDateTime(o.delivery.deliveredAt)}</div>}
                </div>
                <Button size="sm" variant="outline" className="mt-3" asChild><Link href="/delivery">Управление доставкой</Link></Button>
              </Section>
            )}
          </div>
        </div>
      )}
    </>
  );
}
