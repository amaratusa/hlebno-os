"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Ban, Check, CheckCircle2, Loader2, PackageCheck, Search, Wallet } from "lucide-react";
import { DueTimeBadge } from "@/components/orders/due-time-badge";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Pill, type Tone } from "@/components/kit/page";
import { api, ApiError } from "@/lib/api-client";
import { formatDateTime } from "@/lib/dates";
import { formatRub } from "@/lib/money";
import type { PosPayments } from "@/lib/pos/payments";
import { makePayApi } from "../pay-api";
import { newId, type FiscalTask } from "@/lib/pos/fiscal";
import { calcOrderTotals, deliveryFee, parsePackedGrams, prepayRefundSplit, settlementPlan } from "@/lib/pos/preorder";
import { ORDER_PAYMENT_LABELS, ORDER_STATUS_LABELS } from "@/lib/labels";
import { cn } from "@/lib/utils";
import { ApprovalDialog, BigButton } from "./dialogs";
import { Numpad, inputToKop, kopToStr } from "./numpad";
import { PaymentDialog, type PayInput } from "./payment";
import { runAndAck, qtyLabel, type Cashier, type PosSettings } from "../lib";

// ── Типы ответов API ──────────────────────────────────────────────────────────

export interface PosOrderLine { id: string; productId: string | null; name: string; qtyMilli: number; packedQtyMilli: number | null; priceKop: number; amountKop: number; isWeighted: boolean; needsKitchen?: boolean }
export interface PosOrderPayment {
  id: string; kind: "PREPAYMENT" | "SETTLEMENT" | "REFUND"; amountKop: number; cashKop: number; cardKop: number; offsetKop: number; createdAt: string;
  receipt: { id: string; number: number; status: string; fiscalDocNumber: number | null; fiscalMode: string; shift: { number: number } | null } | null;
}
export interface OrderPayView { prepaidKop: number; prepaidCashKop: number; prepaidCardKop: number; remainingKop: number; overpaymentKop: number; status: keyof typeof ORDER_PAYMENT_LABELS }
export interface PosOrder {
  id: string; number: number; status: keyof typeof ORDER_STATUS_LABELS; source: string; paymentStatus: keyof typeof ORDER_PAYMENT_LABELS; dueAt: string | null; createdAt: string;
  isDelivery: boolean; needsKitchen?: boolean; address: string | null; comment: string | null; totalKop: number; orderedTotalKop: number | null; discountKop: number; deliveryFeeKop: number;
  assembledAt: string | null; settledAt: string | null; outletId: string | null; outlet?: { id: string; name: string } | null;
  customer: { name: string; phone: string | null } | null;
  zone: { id: string; name: string; priceKop: number; freeFromKop: number | null } | null; promoCode: { id: string; code: string; discountBp: number | null } | null;
  lines: PosOrderLine[]; payments: PosOrderPayment[]; pay: OrderPayView;
}
export interface OrderCtx {
  outlet: { id: string; name: string }; emulated: boolean; canApprove: boolean; approvers: { id: string; name: string }[]; shift: { id: string; number: number } | null;
  settings: PosSettings; payments?: PosPayments | null;
}
interface OrderReceiptDto { id: string; status: string; fiscalError: string | null; fiscalMode: string }
interface OrderOpResult { receipts?: { receipt: OrderReceiptDto; task: FiscalTask | null }[]; order: PosOrder; duplicate: boolean }
type Approval = { userId: string; pin: string } | null;

export const PAY_TONE: Record<string, Tone> = { UNPAID: "neutral", PARTIAL: "warning", PAID: "olive", REFUNDED: "info" };

/** Контекст кассы для заказов точки: смена, режим ККТ, кто может подтверждать. */
export function useOrderCtx(outletId: string | null) {
  const [ctx, setCtx] = useState<OrderCtx | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const reload = useCallback(async () => {
    if (!outletId) return;
    try { setCtx(await api<OrderCtx>("GET", `/pos/order-context?outletId=${outletId}`)); setErr(null); } catch (e) { setErr(e instanceof ApiError ? e.message : "Не удалось загрузить данные кассы"); }
  }, [outletId]);
  useEffect(() => { const t = setTimeout(() => void reload(), 0); return () => clearTimeout(t); }, [reload]);
  return { ctx, err, reload };
}

export function PayPills({ order }: { order: Pick<PosOrder, "status" | "pay" | "settledAt"> }) {
  return (
    <>
      <Pill tone={order.status === "CANCELLED" ? "danger" : order.status === "DONE" ? "olive" : order.status === "READY" ? "info" : "neutral"}>{ORDER_STATUS_LABELS[order.status]}</Pill>
      <Pill tone={PAY_TONE[order.pay.status] ?? "neutral"}>{ORDER_PAYMENT_LABELS[order.pay.status]}</Pill>
    </>
  );
}

const KIND_LABEL = { PREPAYMENT: "Предоплата", SETTLEMENT: "Расчёт при выдаче", REFUND: "Возврат предоплаты" } as const;

function qtyShort(l: PosOrderLine, milli: number) {
  return l.isWeighted ? `${milli.toLocaleString("ru-RU")} г` : `${milli / 1000} шт`;
}

// ── Панель оплаты заказа ──────────────────────────────────────────────────────

type DialogKind = "prepay" | "assemble" | "settle" | "cancel" | null;

/**
 * «Оплата и расчёт»: предоплата, сборка по факту, выдача с окончательным расчётом, отмена с возвратом.
 * Используется на кассе и в карточке заказа — один и тот же API (/pos/orders/:id/…).
 */
export function OrderPayPanel({ order, ctx, onChanged, className }: { order: PosOrder; ctx: OrderCtx | null; onChanged: () => void | Promise<void>; className?: string }) {
  const [dlg, setDlg] = useState<DialogKind>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [payAmount, setPayAmount] = useState<number | null>(null);
  const [settlePay, setSettlePay] = useState(false);
  const [reason, setReason] = useState("");
  const [approval, setApproval] = useState<{ reason: string; resolve: (a: Approval) => void } | null>(null);

  const closed = order.status === "DONE" || order.status === "CANCELLED" || !!order.settledAt;
  const legacyPaid = order.payments.length === 0 && order.paymentStatus === "PAID";
  const pay = order.pay;
  const plan = settlementPlan(order.totalKop, pay.prepaidKop);
  const hasShift = !!ctx?.shift;
  const outletId = ctx?.outlet.id ?? "";

  const askApproval = (r: string) => new Promise<Approval>((resolve) => setApproval({ reason: r, resolve }));
  async function withApproval<T>(fn: (a: Approval) => Promise<T>): Promise<T | null> {
    try {
      return await fn(null);
    } catch (e) {
      if (e instanceof ApiError && e.code === "approval_required") {
        for (;;) {
          const a = await askApproval(e.message);
          if (!a) return null;
          try {
            const r = await fn(a);
            setApproval(null);
            return r;
          } catch (e2) {
            if (e2 instanceof ApiError && (e2.status === 400 || e2.status === 403 || e2.status === 429)) { toast.error(e2.message); continue; }
            setApproval(null);
            throw e2;
          }
        }
      }
      throw e;
    }
  }

  /** Выполнить пробитие по заданиям ответа (режим «ККТ на этом ПК»); вернуть тексты ошибок ККТ. */
  async function fiscalize(res: OrderOpResult): Promise<string[]> {
    const errs: string[] = [];
    for (const { receipt, task } of res.receipts ?? []) {
      if (task && ctx) {
        setBusy("Печать чека на кассе…");
        const e = await runAndAck(task, ctx.settings, "receipt", receipt.id);
        if (e) errs.push(e);
      } else if (receipt.status === "FAILED" && receipt.fiscalError) errs.push(receipt.fiscalError);
    }
    return errs;
  }

  async function op(path: string, body: Record<string, unknown>, ok: (res: OrderOpResult) => string, opts?: { approval?: boolean }): Promise<boolean> {
    setBusy("Проводим…");
    try {
      const call = (a: Approval) => api<OrderOpResult>("POST", `/pos/orders/${order.id}/${path}`, opts?.approval ? { ...body, approval: a } : body);
      const res = opts?.approval ? await withApproval(call) : await call(null);
      if (!res) return false;
      const errs = await fiscalize(res);
      toast.success(ok(res) + (ctx?.emulated ? " (эмулятор ККТ)" : ""));
      if (errs.length) toast.error(`Чек записан, но ККТ ответила: ${errs[0]}. Повторите пробитие в списке чеков.`);
      await onChanged();
      return true;
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Не удалось выполнить операцию");
      // Сумма или статус заказа могли измениться (другая касса, правка в карточке) — обновляем данные, чтобы диалог показал актуальное.
      if (e instanceof ApiError && e.status < 500) void onChanged();
      return false;
    } finally {
      setBusy(null);
    }
  }

  const payApi = (purpose: "PREPAYMENT" | "SETTLEMENT") => makePayApi({ outletId, payments: ctx?.payments, online: typeof navigator === "undefined" || navigator.onLine, allowOfflineSale: false, purpose, withApproval });
  const payBody = (p: PayInput) => ({ cardKop: p.cardKop, sbpKop: p.sbpKop, paymentIds: p.paymentIds, tenderedKop: p.tenderedKop, cardRrn: p.cardRrn, cardAuthCode: p.cardAuthCode, customerContact: p.customerContact, electronicOnly: p.electronicOnly });

  async function doPrepay(p: PayInput) {
    if (!payAmount) return;
    const done = await op("prepay", { clientId: newId(), outletId, amountKop: payAmount, ...payBody(p) }, () => `Предоплата ${formatRub(payAmount)} принята`);
    if (!done) throw new Error("prepay");
    setPayAmount(null); setDlg(null); setAmount("");
  }
  async function doSettle(p: PayInput | null) {
    const body = { clientId: newId(), outletId, ...(p ? payBody(p) : { cardKop: 0, tenderedKop: 0 }) };
    const done = await op("settle", body, () => (plan.refundKop > 0 ? `Заказ №${order.number} выдан, переплата ${formatRub(plan.refundKop)} возвращена` : `Заказ №${order.number} выдан и рассчитан`), { approval: plan.refundKop > 0 });
    if (!done) { if (p) throw new Error("settle"); return; }
    setSettlePay(false); setDlg(null);
  }
  async function doCancel() {
    const done = await op("cancel", { clientId: newId(), outletId, reason: reason.trim() }, () => (pay.prepaidKop > 0 ? `Заказ №${order.number} отменён, предоплата ${formatRub(pay.prepaidKop)} возвращена` : `Заказ №${order.number} отменён`), { approval: pay.prepaidKop > 0 });
    if (done) { setDlg(null); setReason(""); }
  }

  const remaining = pay.remainingKop;
  const refundSplit = prepayRefundSplit(pay.prepaidKop, pay.prepaidCardKop);

  return (
    <div className={cn("grid gap-3", className)}>
      {!closed && !hasShift && ctx && <p className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">Смена на точке «{ctx.outlet.name}» не открыта — принять оплату или выдать заказ нельзя. Откройте смену на кассе.</p>}
      <div className="grid grid-cols-3 gap-2 text-sm">
        <div className="rounded-xl border px-3 py-2"><div className="text-[11px] text-muted-foreground">Сумма заказа</div><div className="num font-semibold">{formatRub(order.totalKop)}</div></div>
        <div className="rounded-xl border px-3 py-2"><div className="text-[11px] text-muted-foreground">Предоплата</div><div className="num font-semibold">{formatRub(pay.prepaidKop)}</div></div>
        <div className={cn("rounded-xl border px-3 py-2", pay.overpaymentKop > 0 && "border-warning bg-warning-soft", remaining > 0 && !closed && "border-foreground/30")}>
          <div className="text-[11px] text-muted-foreground">{pay.overpaymentKop > 0 ? "Переплата" : "К доплате"}</div>
          <div className="num font-semibold">{formatRub(pay.overpaymentKop > 0 ? pay.overpaymentKop : remaining)}</div>
        </div>
      </div>
      {order.orderedTotalKop != null && order.orderedTotalKop !== order.totalKop && (
        <p className="text-xs text-muted-foreground">Заказано на {formatRub(order.orderedTotalKop)}, собрано по факту на {formatRub(order.totalKop)} ({order.totalKop > order.orderedTotalKop ? "+" : "−"}{formatRub(Math.abs(order.totalKop - order.orderedTotalKop))}).</p>
      )}
      {legacyPaid && <p className="text-xs text-muted-foreground">Заказ отмечен оплаченным вне кассы (сайт, перевод) — чек предоплаты не пробивался.</p>}

      {!closed && (
        <div className="grid grid-cols-2 gap-2">
          {!legacyPaid && remaining > 0 && <Button className="h-11 min-w-0 gap-1.5 rounded-xl px-2.5 text-xs sm:text-sm" disabled={!hasShift || !!busy} onClick={() => { setAmount(kopToStr(remaining)); setDlg("prepay"); }}><Wallet className="shrink-0" /> <span className="truncate">Предоплата</span></Button>}
          <Button variant="outline" className="h-11 min-w-0 gap-1.5 rounded-xl px-2.5 text-xs sm:text-sm" disabled={!!busy} onClick={() => setDlg("assemble")}><PackageCheck className="shrink-0" /> <span className="truncate">{order.assembledAt ? "Пересобрать" : "Собрать по факту"}</span></Button>
          <Button className="h-11 min-w-0 gap-1.5 rounded-xl px-2.5 text-xs sm:text-sm" disabled={!hasShift || !!busy} onClick={() => setDlg("settle")}><CheckCircle2 className="shrink-0" /> <span className="truncate">Выдать заказ</span></Button>
          <Button variant="outline" className="h-11 min-w-0 gap-1.5 rounded-xl px-2.5 text-xs text-destructive sm:text-sm" disabled={!hasShift || !!busy} onClick={() => setDlg("cancel")}><Ban className="shrink-0" /> <span className="truncate">Отменить</span></Button>
        </div>
      )}
      {busy && <p className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="size-3.5 animate-spin" /> {busy}</p>}

      {order.payments.length > 0 && (
        <div className="rounded-xl border">
          <div className="border-b px-3 py-2 text-xs font-medium text-muted-foreground">Платежи по заказу</div>
          {order.payments.map((p) => (
            <div key={p.id} className="flex items-start justify-between gap-3 border-b px-3 py-2 text-sm last:border-b-0">
              <div className="min-w-0">
                <div className="font-medium">{KIND_LABEL[p.kind]}</div>
                <div className="text-xs text-muted-foreground">
                  {formatDateTime(p.createdAt)}
                  {p.receipt && <> · чек №{p.receipt.shift?.number ?? "?"}-{p.receipt.number}{p.receipt.fiscalDocNumber ? ` · ФД ${p.receipt.fiscalDocNumber}` : ""}{p.receipt.fiscalMode === "emulator" ? " · эмулятор" : ""}</>}
                </div>
                {p.kind === "SETTLEMENT" && p.offsetKop > 0 && <div className="text-xs text-muted-foreground">Зачтено аванса {formatRub(p.offsetKop)}</div>}
              </div>
              <div className="text-right">
                <div className={cn("num font-semibold", p.kind === "REFUND" && "text-destructive")}>{p.kind === "REFUND" ? "−" : ""}{formatRub(p.amountKop)}</div>
                <div className="text-xs text-muted-foreground">{[p.cashKop > 0 && `нал. ${formatRub(p.cashKop)}`, p.cardKop > 0 && `карта ${formatRub(p.cardKop)}`].filter(Boolean).join(" · ") || "зачёт аванса"}</div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Предоплата: сумма */}
      <Dialog open={dlg === "prepay" && payAmount === null} onOpenChange={(o) => !o && setDlg(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Предоплата по заказу №{order.number}</DialogTitle>
            <DialogDescription>Сумма заказа {formatRub(order.totalKop)}, внесено {formatRub(pay.prepaidKop)}, осталось {formatRub(remaining)}. Предоплата — не выручка: она станет выручкой при выдаче.</DialogDescription>
          </DialogHeader>
          <div className="num rounded-xl border bg-muted/40 px-4 py-3 text-right text-3xl font-semibold">{amount || "0"} ₽</div>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" className="h-10 rounded-xl" onClick={() => setAmount(kopToStr(remaining))}>Весь остаток</Button>
            <Button variant="outline" className="h-10 rounded-xl" onClick={() => setAmount(kopToStr(Math.round(remaining / 2 / 100) * 100))}>Половина</Button>
          </div>
          <Numpad value={amount} onChange={setAmount} decimals={2} />
          <BigButton disabled={inputToKop(amount) <= 0 || inputToKop(amount) > remaining} onClick={() => setPayAmount(inputToKop(amount))}>Далее · {formatRub(inputToKop(amount))}</BigButton>
          {inputToKop(amount) > remaining && <p className="text-xs text-destructive">Предоплата не может быть больше остатка по заказу.</p>}
        </DialogContent>
      </Dialog>
      {payAmount !== null && (
        <PaymentDialog open totalKop={payAmount} pay={payApi("PREPAYMENT")} title={`Предоплата · заказ №${order.number}`} dueLabel="Принять" submitLabel="Принять предоплату" onClose={() => setPayAmount(null)} onPay={doPrepay} />
      )}

      {/* Сборка по факту */}
      {dlg === "assemble" && <AssembleDialog order={order} onClose={() => setDlg(null)} onSave={async (lines) => { if (await op("assemble", { lines }, () => `Заказ №${order.number} собран по факту`)) setDlg(null); }} />}

      {/* Выдача и расчёт */}
      <Dialog open={dlg === "settle" && !settlePay} onOpenChange={(o) => !o && setDlg(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Выдача заказа №{order.number}</DialogTitle>
            <DialogDescription>Окончательный расчёт: чек «полный расчёт» зачтёт предоплату, выручка засчитается на этой смене.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1 rounded-xl border p-3 text-sm">
            {order.orderedTotalKop != null && order.orderedTotalKop !== order.totalKop && <div className="flex justify-between text-muted-foreground"><span>Заказано</span><span className="num">{formatRub(order.orderedTotalKop)}</span></div>}
            <div className="flex justify-between"><span>Итого по факту</span><span className="num font-semibold">{formatRub(order.totalKop)}</span></div>
            <div className="flex justify-between text-muted-foreground"><span>Предоплата зачтена</span><span className="num">−{formatRub(plan.offsetKop)}</span></div>
            <div className="mt-1 flex justify-between border-t pt-2 text-base font-semibold"><span>{plan.refundKop > 0 ? "Вернуть клиенту" : "К доплате"}</span><span className="num">{formatRub(plan.refundKop > 0 ? plan.refundKop : plan.dueKop)}</span></div>
          </div>
          {!order.assembledAt && order.lines.some((l) => l.isWeighted) && <p className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">Весовые позиции ещё не собраны по факту — расчёт пойдёт по заказанному весу. Сначала нажмите «Собрать по факту», если вес отличается.</p>}
          {plan.refundKop > 0 && <p className="text-xs text-muted-foreground">Переплата вернётся клиенту: {[refundSplit.cardKop > 0 && `на карту / по СБП ${formatRub(Math.min(refundSplit.cardKop, plan.refundKop))}`, refundSplit.cashKop > 0 && `наличными ${formatRub(Math.max(0, plan.refundKop - Math.min(refundSplit.cardKop, plan.refundKop)))}`].filter(Boolean).join(", ")}. Нужно подтверждение управляющего.</p>}
          {plan.dueKop > 0 ? (
            <BigButton onClick={() => setSettlePay(true)}>Принять доплату {formatRub(plan.dueKop)}</BigButton>
          ) : (
            <BigButton disabled={!!busy} onClick={() => void doSettle(null)}>{busy && <Loader2 className="animate-spin" />} Выдать заказ</BigButton>
          )}
        </DialogContent>
      </Dialog>
      {dlg === "settle" && settlePay && plan.dueKop > 0 && (
        <PaymentDialog open totalKop={plan.dueKop} pay={payApi("SETTLEMENT")} title={`Расчёт · заказ №${order.number}`} dueLabel="Доплата" submitLabel="Принять и выдать" onClose={() => setSettlePay(false)} onPay={doSettle} />
      )}

      {/* Отмена */}
      <Dialog open={dlg === "cancel"} onOpenChange={(o) => !o && setDlg(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Отменить заказ №{order.number}</DialogTitle>
            <DialogDescription>{pay.prepaidKop > 0 ? `Предоплата ${formatRub(pay.prepaidKop)} вернётся клиенту чеком возврата: ${[refundSplit.cardKop > 0 && `на карту / по СБП ${formatRub(refundSplit.cardKop)}`, refundSplit.cashKop > 0 && `наличными ${formatRub(refundSplit.cashKop)}`].filter(Boolean).join(", ")}. Нужно подтверждение управляющего.` : "Предоплаты нет — чек возврата не нужен."}</DialogDescription>
          </DialogHeader>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Причина (например, клиент отказался)" className="h-11 rounded-xl" />
          <Button variant="destructive" className="h-12 rounded-xl text-base" disabled={!!busy || reason.trim().length < 3} onClick={() => void doCancel()}>
            {busy && <Loader2 className="animate-spin" />} {pay.prepaidKop > 0 ? `Отменить и вернуть ${formatRub(pay.prepaidKop)}` : "Отменить заказ"}
          </Button>
        </DialogContent>
      </Dialog>

      <ApprovalDialog
        open={!!approval}
        reason={approval?.reason ?? ""}
        approvers={(ctx?.approvers ?? []).map((a): Cashier => ({ id: a.id, name: a.name, role: "", canApprove: true }))}
        onClose={() => { approval?.resolve(null); setApproval(null); }}
        onApprove={async (a) => { approval?.resolve(a); }}
      />
    </div>
  );
}

// ── Сборка по факту ───────────────────────────────────────────────────────────

function AssembleDialog({ order, onClose, onSave }: { order: PosOrder; onClose: () => void; onSave: (lines: { lineId: string; packedQtyMilli: number }[]) => Promise<void> }) {
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries(order.lines.map((l) => {
    const milli = l.packedQtyMilli ?? l.qtyMilli;
    return [l.id, String(l.isWeighted ? milli : milli / 1000)];
  })));
  const [busy, setBusy] = useState(false);
  const parsed = order.lines.map((l) => {
    const g = parsePackedGrams(vals[l.id] ?? "");
    return { l, milli: g == null ? null : l.isWeighted ? g : g * 1000 };
  });
  const bad = parsed.some((x) => x.milli == null);
  const totals = calcOrderTotals(
    order.lines.map((l, i) => ({ name: l.name, productId: l.productId, priceKop: l.priceKop, qtyMilli: l.qtyMilli, packedQtyMilli: parsed[i].milli ?? l.qtyMilli, isWeighted: l.isWeighted })),
    { discountKop: order.discountKop, discountBp: order.promoCode?.discountBp ?? null, deliveryFeeKop: 0 },
  );
  const goods = totals.subtotalKop - totals.discountKop;
  const zone = order.isDelivery ? order.zone : null;
  const fee = zone && (order.deliveryFeeKop === zone.priceKop || order.deliveryFeeKop === 0) ? deliveryFee(zone, goods) : order.deliveryFeeKop;
  const total = goods + fee;
  const base = order.orderedTotalKop ?? order.totalKop;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Сборка заказа №{order.number}</DialogTitle>
          <DialogDescription>Укажите, сколько фактически собрано: вес в граммах, штучные позиции — в штуках. Сумма пересчитается.</DialogDescription>
        </DialogHeader>
        <div className="rounded-xl border">
          {order.lines.map((l, i) => (
            <div key={l.id} className="flex items-center justify-between gap-3 border-b px-3 py-2 last:border-b-0">
              <div className="min-w-0 text-sm">
                <div className="truncate font-medium">{l.name}</div>
                <div className="text-xs text-muted-foreground">заказано {qtyShort(l, l.isWeighted ? l.qtyMilli : l.qtyMilli)} · {formatRub(l.priceKop)}{l.isWeighted ? "/кг" : ""}</div>
                <div className="num text-xs text-muted-foreground">= {parsed[i].milli == null ? "—" : formatRub(totals.lines[i].grossKop)}</div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Input inputMode="numeric" value={vals[l.id] ?? ""} onChange={(e) => setVals({ ...vals, [l.id]: e.target.value.replace(/[^\d]/g, "") })} aria-label={`Фактически: ${l.name}`} className={cn("num h-10 w-20 rounded-xl text-right", parsed[i].milli == null && "border-destructive")} />
                <span className="w-5 text-xs text-muted-foreground">{l.isWeighted ? "г" : "шт"}</span>
              </div>
            </div>
          ))}
        </div>
        <div className="grid gap-0.5 rounded-xl bg-muted/40 px-3 py-2 text-sm">
          {totals.discountKop > 0 && <div className="flex justify-between text-muted-foreground"><span>Скидка</span><span className="num">−{formatRub(totals.discountKop)}</span></div>}
          {fee > 0 && <div className="flex justify-between text-muted-foreground"><span>Доставка</span><span className="num">{formatRub(fee)}</span></div>}
          <div className="flex justify-between font-semibold"><span>Новая сумма</span><span className="num">{formatRub(total)}</span></div>
          <div className="flex justify-between text-xs text-muted-foreground"><span>Было</span><span className="num">{formatRub(base)} ({total === base ? "без изменений" : `${total > base ? "+" : "−"}${formatRub(Math.abs(total - base))}`})</span></div>
        </div>
        <BigButton disabled={bad || busy} onClick={async () => { setBusy(true); try { await onSave(parsed.map((x) => ({ lineId: x.l.id, packedQtyMilli: x.milli as number }))); } finally { setBusy(false); } }}>
          {busy && <Loader2 className="animate-spin" />} Сохранить сборку
        </BigButton>
      </DialogContent>
    </Dialog>
  );
}

// ── Список заказов на кассе ───────────────────────────────────────────────────

export interface PosOrderRow {
  id: string;
  number: number;
  status: PosOrder["status"];
  source?: string;
  dueAt: string | null;
  isDelivery: boolean;
  needsKitchen?: boolean;
  totalKop: number;
  customer: { name: string } | null;
  pay: OrderPayView;
  settledAt: string | null;
}

export function PreordersSheet({
  open,
  onOpenChange,
  outletId,
  focusOrderId,
  onFocusOrderHandled,
  onOrdersLoaded,
  onChanged,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  outletId: string;
  focusOrderId?: string | null;
  onFocusOrderHandled?: () => void;
  onOrdersLoaded?: (rows: PosOrderRow[]) => void;
  onChanged?: () => void;
}) {
  const [list, setList] = useState<PosOrderRow[] | null>(null);
  const [selId, setSelId] = useState<string | null>(null);
  const [sel, setSel] = useState<PosOrder | null>(null);
  const [q, setQ] = useState("");
  const [tab, setTab] = useState<"open" | "done">("open");
  const [statusBusy, setStatusBusy] = useState(false);
  const { ctx, reload: reloadCtx } = useOrderCtx(open ? outletId : null);

  const load = useCallback(async () => {
    try {
      const rows = await api<PosOrderRow[]>("GET", `/pos/orders?outletId=${outletId}`);
      setList(rows);
      onOrdersLoaded?.(rows);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Не удалось загрузить заказы");
      setList([]);
    }
  }, [outletId, onOrdersLoaded]);

  const loadSel = useCallback(async (id: string) => {
    try {
      setSel(await api<PosOrder>("GET", `/pos/orders/${id}`));
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Не удалось открыть заказ");
      setSelId(null);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => { void load(); void reloadCtx(); }, 0);
    return () => clearTimeout(t);
  }, [open, load, reloadCtx]);

  useEffect(() => {
    if (!open || !focusOrderId) return;
    const t = setTimeout(() => {
      setTab("open");
      setSelId(focusOrderId);
      onFocusOrderHandled?.();
    }, 0);
    return () => clearTimeout(t);
  }, [open, focusOrderId, onFocusOrderHandled]);

  useEffect(() => {
    if (!selId) return;
    const t = setTimeout(() => void loadSel(selId), 0);
    return () => clearTimeout(t);
  }, [selId, loadSel]);

  const cur = sel && sel.id === selId ? sel : null;

  async function changeStatus(order: PosOrder, nextStatus: "CONFIRMED" | "READY") {
    setStatusBusy(true);
    try {
      await api("POST", `/orders/${order.id}/status`, { status: nextStatus });
      toast.success(nextStatus === "CONFIRMED" ? `Заказ №${order.number} принят` : `Заказ №${order.number} готов к выдаче`);
      await Promise.all([loadSel(order.id), load(), reloadCtx()]);
      onChanged?.();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Не удалось обновить статус заказа");
    } finally {
      setStatusBusy(false);
    }
  }

  const shown = (list ?? []).filter((r) => (tab === "open" ? r.status !== "DONE" && r.status !== "CANCELLED" : r.status === "DONE" || r.status === "CANCELLED")).filter((r) => !q.trim() || String(r.number).includes(q.trim().replace("#", "")) || (r.customer?.name ?? "").toLowerCase().includes(q.trim().toLowerCase()));
  const openCount = (list ?? []).filter((r) => r.status !== "DONE" && r.status !== "CANCELLED").length;

  return (
    <Sheet open={open} onOpenChange={(o) => { if (!o) { setSelId(null); setSel(null); } onOpenChange(o); }}>
      <SheetContent side="right" className="flex !w-full !max-w-full flex-col gap-0 p-0 sm:!max-w-lg">
        <SheetHeader className="border-b p-4 pr-12">
          <SheetTitle className="flex items-center gap-2">
            {cur && <button type="button" onClick={() => setSelId(null)} className="rounded-md p-1 hover:bg-muted" aria-label="К списку заказов"><ArrowLeft className="size-4" /></button>}
            {cur ? `Заказ №${cur.number}` : "Предзаказы"}
          </SheetTitle>
          <SheetDescription>{cur ? "Предоплата, сборка по факту и расчёт при выдаче" : "Приём предоплаты, сборка и выдача заказов точки"}</SheetDescription>
        </SheetHeader>
        {!selId ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="grid gap-2 border-b p-3">
              <div className="relative"><Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="№ заказа или имя клиента" className="h-10 rounded-xl pl-9" /></div>
              <div className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1 text-sm">
                {(["open", "done"] as const).map((t) => <button key={t} type="button" onClick={() => setTab(t)} className={cn("rounded-lg py-1.5 font-medium", tab === t ? "bg-background shadow-sm" : "text-muted-foreground")}>{t === "open" ? `Открытые${openCount ? ` · ${openCount}` : ""}` : "Закрытые за сутки"}</button>)}
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {list === null ? <div className="p-6 text-center"><Loader2 className="mx-auto animate-spin text-muted-foreground" /></div> : shown.length === 0 ? (
                <p className="p-6 text-center text-sm text-muted-foreground">{tab === "open" ? "Открытых заказов нет." : "За последние сутки закрытых заказов нет."}</p>
              ) : shown.map((r) => (
                <button key={r.id} type="button" onClick={() => setSelId(r.id)} className="flex w-full items-center justify-between gap-3 border-b px-4 py-3 text-left hover:bg-muted/60">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium">№{r.number}<PayPills order={r} /></div>
                    <div className="truncate text-xs text-muted-foreground">{r.customer?.name ?? "Без клиента"}{r.dueAt ? ` · ${formatDateTime(r.dueAt)}` : ""}{r.isDelivery ? " · доставка" : ""}</div>
                    {r.dueAt && (
                      <div className="mt-1 flex flex-wrap items-center gap-1">
                        <DueTimeBadge dueAt={r.dueAt} status={r.status} isDelivery={r.isDelivery} needsKitchen={r.needsKitchen} variant="compact" />
                      </div>
                    )}
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="num font-semibold">{formatRub(r.totalKop)}</div>
                    {r.status !== "DONE" && r.status !== "CANCELLED" && <div className="num text-xs text-muted-foreground">{r.pay.prepaidKop > 0 ? `внесено ${formatRub(r.pay.prepaidKop)}` : "без предоплаты"}</div>}
                  </div>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden p-4">
            {!cur ? <div className="p-6 text-center"><Loader2 className="mx-auto animate-spin text-muted-foreground" /></div> : (
              <div className="grid min-w-0 gap-4">
                <div className="flex flex-wrap items-center gap-2"><PayPills order={cur} />{cur.isDelivery && <Pill tone="info">Доставка</Pill>}{cur.source === "SITE" && <Pill>С сайта</Pill>}</div>
                {cur.dueAt && (
                  <div className="[&>div]:mb-0">
                    <DueTimeBadge dueAt={cur.dueAt} status={cur.status} isDelivery={cur.isDelivery} needsKitchen={cur.needsKitchen} variant="banner" />
                  </div>
                )}
                {cur.status === "NEW" && (
                  <Button
                    data-testid="pos-accept-order-btn"
                    className="h-11 w-full rounded-xl font-medium"
                    disabled={statusBusy}
                    onClick={() => void changeStatus(cur, "CONFIRMED")}
                  >
                    {statusBusy ? <Loader2 className="animate-spin" /> : <Check />} Принять заказ
                  </Button>
                )}
                {(cur.status === "CONFIRMED" || cur.status === "IN_PRODUCTION") && (
                  <Button
                    data-testid="pos-ready-order-btn"
                    className="h-11 w-full rounded-xl bg-emerald-600 font-medium text-white hover:bg-emerald-700"
                    disabled={statusBusy}
                    onClick={() => void changeStatus(cur, "READY")}
                  >
                    {statusBusy ? <Loader2 className="animate-spin" /> : <PackageCheck />} Готов к выдаче
                  </Button>
                )}
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                  <dt className="text-muted-foreground">Клиент</dt><dd>{cur.customer ? `${cur.customer.name}${cur.customer.phone ? ` · ${cur.customer.phone}` : ""}` : "—"}</dd>
                  {cur.dueAt && <><dt className="text-muted-foreground">Выдача</dt><dd>{formatDateTime(cur.dueAt)}</dd></>}
                  {cur.address && <><dt className="text-muted-foreground">Адрес</dt><dd>{cur.address}</dd></>}
                  {cur.comment && <><dt className="text-muted-foreground">Комментарий</dt><dd>{cur.comment}</dd></>}
                </dl>
                <div className="rounded-xl border">
                  {cur.lines.map((l) => (
                    <div key={l.id} className="flex justify-between gap-2 border-b px-3 py-2 text-sm last:border-b-0">
                      <div className="min-w-0"><div>{l.name}</div><div className="text-xs text-muted-foreground">{l.packedQtyMilli != null ? <>собрано {qtyShort(l, l.packedQtyMilli)} <span className="opacity-70">(заказано {qtyShort(l, l.qtyMilli)})</span></> : qtyLabel(l.qtyMilli, l.isWeighted, l.isWeighted ? "кг" : "шт")} × {formatRub(l.priceKop)}</div></div>
                      <span className="num shrink-0">{formatRub(l.amountKop)}</span>
                    </div>
                  ))}
                  {cur.deliveryFeeKop > 0 && <div className="flex justify-between border-b px-3 py-2 text-sm"><span>Доставка</span><span className="num">{formatRub(cur.deliveryFeeKop)}</span></div>}
                  {cur.discountKop > 0 && <div className="flex justify-between border-b px-3 py-2 text-sm text-muted-foreground"><span>Скидка</span><span className="num">−{formatRub(cur.discountKop)}</span></div>}
                </div>
                <OrderPayPanel order={cur} ctx={ctx} onChanged={async () => { await Promise.all([loadSel(cur.id), load(), reloadCtx()]); onChanged?.(); }} />
              </div>
            )}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
