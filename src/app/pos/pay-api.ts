"use client";

import { api } from "@/lib/api-client";
import type { DisplayPay } from "@/lib/pos/display";
import type { PaymentChannel, PaymentView, PosPayments } from "@/lib/pos/payments";

export type Approval = { userId: string; pin: string } | null;
export type WithApproval = <T>(fn: (a: Approval) => Promise<T>) => Promise<T | null>;
export type PayPurpose = "SALE" | "PREPAYMENT" | "SETTLEMENT";

/** Всё, что окну оплаты нужно от кассы: настройки точки, связь, вызовы платёжного API и вывод на экран покупателя. */
export interface PayApi {
  payments: PosPayments | null;
  online: boolean;
  /** Чек из очереди без связи допустим (касса). В заказах оплата возможна только онлайн. */
  allowOfflineSale: boolean;
  purpose: PayPurpose;
  start(channel: PaymentChannel, amountKop: number): Promise<PaymentView>;
  get(id: string): Promise<PaymentView>;
  cancel(id: string): Promise<PaymentView>;
  emulate(id: string, decision: "paid" | "declined"): Promise<PaymentView>;
  /** Подтверждение карты вручную: нужен руководитель. null — отказались от PIN. */
  manual(amountKop: number, rrn: string | null): Promise<PaymentView | null>;
  reverse(id: string, reason: string): Promise<PaymentView | null>;
  onDisplay?: (pay: DisplayPay | null) => void;
}

const newId = () => crypto.randomUUID();

export function makePayApi(o: { outletId: string; payments: PosPayments | null | undefined; online: boolean; allowOfflineSale: boolean; purpose: PayPurpose; withApproval: WithApproval; onDisplay?: (pay: DisplayPay | null) => void }): PayApi {
  return {
    payments: o.payments ?? null,
    online: o.online,
    allowOfflineSale: o.allowOfflineSale,
    purpose: o.purpose,
    onDisplay: o.onDisplay,
    start: (channel, amountKop) => api<PaymentView>("POST", "/pos/payments", { clientId: newId(), outletId: o.outletId, channel, amountKop, purpose: o.purpose }),
    get: (id) => api<PaymentView>("GET", `/pos/payments/${id}`),
    cancel: (id) => api<PaymentView>("POST", `/pos/payments/${id}/cancel`, {}),
    emulate: (id, decision) => api<PaymentView>("POST", `/pos/payments/${id}/emulate`, { decision }),
    manual: (amountKop, rrn) => o.withApproval((approval) => api<PaymentView>("POST", "/pos/payments/manual", { clientId: newId(), outletId: o.outletId, amountKop, rrn: rrn || null, purpose: o.purpose, approval })),
    reverse: (id, reason) => o.withApproval((approval) => api<PaymentView>("POST", `/pos/payments/${id}/reverse`, { reason, approval })),
  };
}

/** Как платёж выглядит на экране покупателя. */
export function displayPayOf(v: PaymentView | null, channel: PaymentChannel, amountKop: number, emulated: boolean): DisplayPay {
  const state: DisplayPay["state"] = !v || v.status === "PENDING" ? "waiting" : v.status === "APPROVED" ? "approved" : v.status === "EXPIRED" ? "timeout" : v.status === "CANCELLED" ? "cancelled" : "failed";
  return { channel, state, amountKop, qr: state === "waiting" && v?.qrPayload ? v.qrPayload.slice(0, 1000) : null, emulated: v?.emulated ?? emulated, expiresAt: state === "waiting" ? v?.expiresAt ?? null : null, message: v?.message?.slice(0, 200) ?? null };
}
