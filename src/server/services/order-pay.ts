import { db } from "../db";
import { serialize } from "./common";
import { orderPayState, type OrderPayState, type PayLedgerItem } from "@/lib/pos/preorder";
import type { Prisma } from "@/generated/prisma/client";

type Tx = Prisma.TransactionClient;

/** Платежи заказа в виде журнала для расчёта состояния. */
export const ledgerOf = (rows: { kind: "PREPAYMENT" | "SETTLEMENT" | "REFUND"; cashKop: bigint; cardKop: bigint; offsetKop: bigint }[]): PayLedgerItem[] =>
  rows.map((p) => ({ kind: p.kind, cashKop: Number(p.cashKop), cardKop: Number(p.cardKop), offsetKop: Number(p.offsetKop) }));

/**
 * Пересчитать предоплату и статус оплаты заказа по журналу платежей.
 * Заказы без платежей на кассе, отмеченные вручную как «оплачен» или «возврат» (оплата на сайте, перевод), не трогаем.
 */
export async function recomputeOrderPay(tx: Tx | typeof db, orderId: string): Promise<OrderPayState | null> {
  const o = await tx.order.findUnique({ where: { id: orderId }, include: { payments: true } });
  if (!o) return null;
  const ledger = ledgerOf(o.payments);
  const legacy = ledger.length === 0 && Number(o.prepaidKop) === 0 && (o.paymentStatus === "PAID" || o.paymentStatus === "REFUNDED");
  const st = orderPayState(Number(o.totalKop), ledger, { settled: !!o.settledAt, cancelled: o.status === "CANCELLED", legacyPaid: o.paymentStatus === "PAID" && legacy });
  if (legacy) return st;
  await tx.order.update({ where: { id: orderId }, data: { prepaidKop: BigInt(st.prepaidKop), paymentStatus: st.status } });
  return st;
}

/** Состояние оплаты заказа, загруженного вместе с платежами. */
export function payOf(o: { totalKop: bigint; status: string; settledAt: Date | null; paymentStatus: string; prepaidKop: bigint; payments: { kind: "PREPAYMENT" | "SETTLEMENT" | "REFUND"; cashKop: bigint; cardKop: bigint; offsetKop: bigint }[] }): OrderPayState {
  const ledger = ledgerOf(o.payments);
  const legacyPaid = o.paymentStatus === "PAID" && ledger.length === 0 && Number(o.prepaidKop) === 0;
  return orderPayState(Number(o.totalKop), ledger, { settled: !!o.settledAt, cancelled: o.status === "CANCELLED", legacyPaid });
}

/** Заказ для API: данные, состояние оплаты и платежи со ссылкой на чеки. */
export function orderView<T extends { totalKop: bigint; status: string; settledAt: Date | null; paymentStatus: string; prepaidKop: bigint; payments: { kind: "PREPAYMENT" | "SETTLEMENT" | "REFUND"; cashKop: bigint; cardKop: bigint; offsetKop: bigint }[] }>(o: T) {
  return { ...serialize(o), pay: payOf(o) };
}

/** Связи для заказа с платежами и чеками (используются и в API заказов, и на кассе). */
export const orderPayInclude = {
  payments: {
    orderBy: { createdAt: "asc" },
    include: { receipt: { select: { id: true, number: true, status: true, fiscalDocNumber: true, fiscalMode: true, shift: { select: { number: true } } } } },
  },
} as const satisfies Prisma.OrderInclude;
