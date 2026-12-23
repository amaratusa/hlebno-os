"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeft, Ban, ExternalLink, Headphones, Pencil, Trash2 } from "lucide-react";
import type { OrderSupportTicketSummary } from "@/server/ops/support";
import { Button } from "@/components/ui/button";
import { PageHeader, Pill, Section } from "@/components/kit/page";
import { useConfirm } from "@/components/kit/confirm";
import { api } from "@/lib/api-client";
import { humanizeApiError } from "@/lib/validation-messages";
import { CashConfirm, cashPending } from "@/components/delivery/cash-confirm";
import { OrderPayPanel, PayPills, useOrderCtx, type PosOrder } from "@/app/pos/parts/preorders";
import { formatRub } from "@/lib/money";
import { formatDateTime } from "@/lib/dates";
import { DELIVERY_STATUS_LABELS, formatQty, ORDER_PAYMENT_LABELS, ORDER_SOURCE_LABELS, ORDER_STATUS_LABELS } from "@/lib/labels";
import { CarrierBadge, SourceBadge } from "@/components/delivery/source-badge";
import { DueTimeBadge } from "@/components/orders/due-time-badge";
import { OrderForm, type OrderOpts } from "../order-form";
import { NEXT, ORDER_TONE } from "../shared";

interface Order {
  id: string; number: number; status: keyof typeof ORDER_STATUS_LABELS; source: keyof typeof ORDER_SOURCE_LABELS; paymentStatus: keyof typeof ORDER_PAYMENT_LABELS;
  legalEntityId: string; outletId: string | null; customerId: string | null; dueAt: string | null; createdAt: string; isDelivery: boolean; address: string | null; zoneId: string | null;
  recipientName?: string|null; recipientPhone?: string|null;
  deliveryFeeKop: number; discountKop: number; totalKop: number; comment: string | null; externalId: string | null;
  customer: { id: string; name: string; phone: string | null } | null; outlet: { name: string } | null; zone: { name: string } | null; promoCode: { code: string } | null;
  lines: { id: string; productId: string | null; name: string; qtyMilli: number; packedQtyMilli?: number | null; priceKop: number; amountKop: number }[];
  prepaidKop?: number; orderedTotalKop?: number | null; assembledAt?: string | null;
  trackingToken?: string | null; cancelReason?: string | null;
  review?: { id: string; score: number; tags: string[]; comment: string | null; createdAt: string } | null;
  delivery: { id: string; status: keyof typeof DELIVERY_STATUS_LABELS; carrier?: string; cashToCollectKop?: number; cashCollectedKop?: number | null; cashCollectedAt?: string | null; scheduledAt: string | null; deliveredAt: string | null; courier: { name: string } | null } | null;
}

/** «Оплата и расчёт»: предоплата, сборка по факту, выдача и отмена с возвратом — те же операции, что на кассе. */
function OrderPaySection({ orderId, outletId, onChanged }: { orderId: string; outletId: string | null; onChanged: () => void }) {
  const [order, setOrder] = useState<PosOrder | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const { ctx, err: ctxErr, reload } = useOrderCtx(outletId);
  const load = useCallback(async () => {
    try { setOrder(await api<PosOrder>("GET", `/pos/orders/${orderId}`)); setErr(null); } catch (e) { setErr(e instanceof Error ? e.message : "Не удалось загрузить оплату"); }
  }, [orderId]);
  useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); }, [load]);
  return (
    <Section padded title="Оплата и расчёт" actions={order && <PayPills order={order} />} description="Предоплата — не выручка: выручка засчитывается при выдаче заказа">
      {!outletId ? <p className="text-sm text-muted-foreground">Укажите точку заказа («Изменить»), чтобы принимать оплату.</p>
        : err || ctxErr ? <p className="text-sm text-destructive">{err ?? ctxErr}</p>
        : !order ? <p className="text-sm text-muted-foreground">Загрузка…</p>
        : <OrderPayPanel order={order} ctx={ctx} onChanged={async () => { await Promise.all([load(), reload()]); onChanged(); }} />}
    </Section>
  );
}

export function OrderView({ order: o, opts, canEdit, canPos, canDeliveryEdit, supportTickets = [] }: { order: Order; opts: OrderOpts | null; canEdit: boolean; canPos: boolean; canDeliveryEdit?: boolean; supportTickets?: OrderSupportTicketSummary[] }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [edit, setEdit] = useState(false);
  const closed = o.status === "DONE" || o.status === "CANCELLED";
  const aggregator = o.delivery?.carrier === "AGGREGATOR";
  const setStatus = async (status: string, msg: string, reason?: string) => {
    try { await api("POST", `/orders/${o.id}/status`, { status, reason }); toast.success(msg); router.refresh(); } catch (e) { toast.error(humanizeApiError(e, "Ошибка")); }
  };
  const subtotal = o.lines.reduce((s, l) => s + l.amountKop, 0);

  return (
    <>
      <Link href="/orders" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> Заказы</Link>
      <PageHeader
        title={`Заказ №${o.number}`}
        eyebrow={<div className="flex flex-wrap gap-1"><Pill tone={ORDER_TONE[o.status]}>{ORDER_STATUS_LABELS[o.status]}</Pill><Pill tone={o.paymentStatus === "PAID" ? "olive" : o.paymentStatus === "PARTIAL" ? "warning" : "neutral"}>{ORDER_PAYMENT_LABELS[o.paymentStatus]}</Pill><SourceBadge source={o.source} /><CarrierBadge carrier={o.delivery?.carrier} /></div>}
        description={`${ORDER_SOURCE_LABELS[o.source]}${o.externalId && !o.externalId.startsWith("web:") ? ` · №${o.externalId} на сайте` : ""} · создан ${formatDateTime(o.createdAt)}${o.dueAt ? ` · к ${formatDateTime(o.dueAt)}` : ""}`}
        actions={canEdit && !edit && (
          <>
            {NEXT[o.status]?.filter((n) => (n.to !== "DELIVERING" || (o.isDelivery && !aggregator)) && !(aggregator && n.to === "DONE")).map((n) => <Button key={n.to} size="sm" onClick={() => setStatus(n.to, `Статус: ${ORDER_STATUS_LABELS[n.to as keyof typeof ORDER_STATUS_LABELS]}`)}>{n.label}</Button>)}
            {!closed && <Button size="sm" variant="outline" onClick={() => setEdit(true)}><Pencil /> Изменить</Button>}
            {!closed && <Button size="sm" variant="ghost" onClick={async () => { const reason = window.prompt("Причина отмены"); if (!reason) return; if (await confirm({ title: "Отменить заказ?", confirmLabel: "Отменить заказ", destructive: true })) setStatus("CANCELLED", "Заказ отменён", reason); }}><Ban /> Отменить</Button>}
            {(o.status === "NEW" || o.status === "CANCELLED") && <Button size="sm" variant="ghost" onClick={async () => {
              if (!(await confirm({ title: "Удалить заказ?", confirmLabel: "Удалить", destructive: true }))) return;
              await api("DELETE", `/orders/${o.id}`); toast.success("Заказ удалён"); router.push("/orders");
            }}><Trash2 /> Удалить</Button>}
          </>
        )}
      />
      {o.dueAt && <DueTimeBadge dueAt={o.dueAt} status={o.status} isDelivery={o.isDelivery} variant="banner" />}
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
                    <tr key={l.id} className="border-b"><td className="px-3 py-2">{l.name}</td><td className="num px-3 py-2 text-right">{l.packedQtyMilli != null && l.packedQtyMilli !== l.qtyMilli ? <>{formatQty(l.packedQtyMilli)} <span className="text-xs text-muted-foreground">из {formatQty(l.qtyMilli)}</span></> : formatQty(l.qtyMilli)}</td><td className="num px-3 py-2 text-right">{formatRub(l.priceKop)}</td><td className="num px-3 py-2 text-right">{formatRub(l.amountKop)}</td></tr>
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
            {canPos && <OrderPaySection orderId={o.id} outletId={o.outletId ?? opts?.outlets[0]?.value ?? null} onChanged={() => router.refresh()} />}
            <Section padded title="Клиент">
              {o.recipientName && <div className="mb-2 text-sm"><b>Получатель: </b>{o.recipientName} · {o.recipientPhone}</div>}
              {o.customer ? (
                <div className="text-sm"><Link className="font-medium hover:underline" href={`/customers?q=${encodeURIComponent(o.customer.name)}`}>{o.customer.name}</Link>{o.customer.phone && <div className="text-muted-foreground">{o.customer.phone}</div>}</div>
              ) : <p className="text-sm text-muted-foreground">Без карточки клиента</p>}
              {o.outlet && <p className="mt-2 text-sm text-muted-foreground">Точка: {o.outlet.name}</p>}
              {o.comment && <p className="mt-3 border-t pt-3 text-sm">{o.comment}</p>}
            </Section>
            {o.review && (
              <Section padded title="Отзыв клиента" actions={<Pill tone={o.review.score >= 4 ? "olive" : o.review.score === 3 ? "warning" : "danger"}>{["", "😣", "😕", "😐", "🙂", "😍"][o.review.score] ?? "⭐"} {o.review.score}/5</Pill>}>
                <div className="space-y-2 text-sm">
                  <div className="text-xs text-muted-foreground">Оставлен {formatDateTime(o.review.createdAt)}</div>
                  {o.review.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {o.review.tags.map((t) => <Pill key={t} tone="neutral">{t}</Pill>)}
                    </div>
                  )}
                  {o.review.comment && <p className="border-t pt-2">{o.review.comment}</p>}
                </div>
              </Section>
            )}
            {o.isDelivery && (
              <Section padded title="Доставка" actions={o.delivery && <Pill tone={o.delivery.status === "DELIVERED" ? "olive" : o.delivery.status === "FAILED" ? "danger" : "info"}>{DELIVERY_STATUS_LABELS[o.delivery.status]}</Pill>}>
                <div className="space-y-1 text-sm">
                  <div>{o.address}</div>
                  {o.zone && <div className="text-muted-foreground">Зона: {o.zone.name}</div>}
                  {aggregator && <div className="text-muted-foreground">Везёт курьер агрегатора — в ОС только кухня.</div>}
                  {o.delivery?.courier && <div className="text-muted-foreground">Курьер: {o.delivery.courier.name}</div>}
                  {o.delivery?.deliveredAt && <div className="text-muted-foreground">Доставлено: {formatDateTime(o.delivery.deliveredAt)}</div>}
                  {o.trackingToken && <div>Ссылка для гостя: <a className="text-olive break-all hover:underline" href={`/t/${o.trackingToken}`}>/t/{o.trackingToken.slice(0, 8)}…</a></div>}
                  {o.cancelReason && <div className="text-destructive">Отмена: {o.cancelReason}</div>}
                </div>
                {canDeliveryEdit && o.delivery && cashPending(o.delivery) && (
                  <CashConfirm deliveryId={o.delivery.id} dueKop={Number(o.delivery.cashToCollectKop ?? 0)} collectedKop={o.delivery.cashCollectedAt ? o.delivery.cashCollectedKop ?? null : null} onDone={() => router.refresh()} />
                )}
                <Button size="sm" variant="outline" className="mt-3" asChild><Link href="/delivery">Управление доставкой</Link></Button>
              </Section>
            )}
            {supportTickets.length > 0 ? (
              <Section
                padded
                title="Обращения в поддержку"
                actions={<Pill tone="info">{supportTickets.length}</Pill>}
              >
                <div className="space-y-2.5 text-sm">
                  {supportTickets.map((t) => (
                    <div key={t.id} className="rounded-md border border-border/60 bg-muted/20 p-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="font-medium">Обращение #{t.number}</span>
                        <Pill tone={t.status === "OPEN" ? "warning" : t.status === "IN_PROGRESS" ? "info" : "olive"}>
                          {t.status === "OPEN" ? "Новое" : t.status === "IN_PROGRESS" ? "В работе" : "Закрыто"}
                        </Pill>
                      </div>
                      <div className="mt-1 text-xs text-muted-foreground">
                        {t.assignedByName ? `Ответственный: ${t.assignedByName} · ` : ""}
                        {formatDateTime(t.updatedAt)} MSK
                      </div>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <Button size="sm" variant="outline" asChild>
                          <Link href={`/support?q=${encodeURIComponent(String(t.number))}`}>
                            <Headphones className="size-3.5" /> В поддержке
                          </Link>
                        </Button>
                        {t.topicUrl && (
                          <Button size="sm" variant="outline" asChild>
                            <a href={t.topicUrl} target="_blank" rel="noopener noreferrer">
                              Тема в Telegram <ExternalLink className="size-3.5" />
                            </a>
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </Section>
            ) : (
              <Section padded title="Поддержка">
                <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
                  <span>Обращений по заказу нет</span>
                  <Link href="/support" className="text-xs font-medium text-foreground hover:underline">
                    Все обращения
                  </Link>
                </div>
              </Section>
            )}
          </div>
        </div>
      )}
    </>
  );
}
