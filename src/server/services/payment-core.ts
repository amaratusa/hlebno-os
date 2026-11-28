import type { OutletPaymentConfig, PaymentTransaction, Prisma } from "@/generated/prisma/client";
import { db } from "../db";
import { isDemo } from "../demo";
import { getAdapter } from "../payments/registry";
import { decryptSecrets } from "../payments/secrets";
import { NotConnectedError, type PaymentAdapter, type TxSnapshot, type TxState } from "../payments/types";
import {
  DEFAULT_CARD_TIMEOUT_SEC, DEFAULT_SBP_TIMEOUT_SEC, PROVIDER_BY_ID, effectiveChannel, isFinal,
  type PaymentTxStatus, type PaymentView, type PosPayments,
} from "@/lib/pos/payments";

type Tx = Prisma.TransactionClient | typeof db;

/** Платёжные настройки точки в том виде, в котором ими пользуется сервер (с расшифрованными секретами — только в памяти). */
export interface OutletPay {
  outletId: string;
  cardProvider: string;
  sbpProvider: string;
  allowManualCard: boolean;
  cardTimeoutSec: number;
  sbpTimeoutSec: number;
  /** Несекретные поля по провайдерам. */
  config: Record<string, Record<string, string>>;
  secrets: Record<string, Record<string, string>>;
  row: OutletPaymentConfig | null;
}

/** Точка без сохранённых настроек: на демо-стенде — эмулятор, иначе карта вручную и без СБП. */
export function defaultOutletPay(outletId: string): OutletPay {
  const demo = isDemo();
  return {
    outletId, cardProvider: demo ? "emulator" : "manual", sbpProvider: demo ? "emulator" : "none", allowManualCard: true,
    cardTimeoutSec: DEFAULT_CARD_TIMEOUT_SEC, sbpTimeoutSec: DEFAULT_SBP_TIMEOUT_SEC, config: {}, secrets: {}, row: null,
  };
}

export async function loadOutletPay(outletId: string, client: Tx = db): Promise<OutletPay> {
  const row = await client.outletPaymentConfig.findUnique({ where: { outletId } });
  if (!row) return defaultOutletPay(outletId);
  const cfg = (row.config && typeof row.config === "object" && !Array.isArray(row.config) ? row.config : {}) as Record<string, Record<string, string>>;
  return {
    outletId, cardProvider: row.cardProvider, sbpProvider: row.sbpProvider, allowManualCard: row.allowManualCard,
    cardTimeoutSec: row.cardTimeoutSec, sbpTimeoutSec: row.sbpTimeoutSec, config: cfg, secrets: decryptSecrets(row.secretsEnc), row,
  };
}

export const channelsOf = (p: OutletPay) => ({ card: effectiveChannel("CARD", p.cardProvider), sbp: effectiveChannel("SBP", p.sbpProvider) });

export async function paymentsForPos(outletId: string): Promise<PosPayments> {
  const p = await loadOutletPay(outletId);
  const c = channelsOf(p);
  return { card: { ...c.card, allowManual: p.allowManualCard, timeoutSec: p.cardTimeoutSec }, sbp: { ...c.sbp, timeoutSec: p.sbpTimeoutSec } };
}

export function adapterFor(p: OutletPay, providerId: string, now?: () => Date): PaymentAdapter | null {
  return getAdapter(providerId, { config: p.config[providerId] ?? {}, secrets: p.secrets[providerId] ?? {} }, now);
}

const asRecord = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export function snapshotOf(t: PaymentTransaction, parent?: PaymentTransaction | null): TxSnapshot {
  return {
    id: t.id, channel: t.channel, kind: t.kind, amountKop: Number(t.amountKop), createdAt: t.createdAt, expiresAt: t.expiresAt, providerTxId: t.providerTxId, raw: asRecord(t.raw),
    ...(parent ? { parent: { id: parent.id, providerTxId: parent.providerTxId, rrn: parent.rrn, amountKop: Number(parent.amountKop), channel: parent.channel, raw: asRecord(parent.raw) } } : {}),
  };
}

export function viewOf(t: PaymentTransaction): PaymentView {
  return {
    id: t.id, channel: t.channel, kind: t.kind, status: t.status, amountKop: Number(t.amountKop), provider: t.provider,
    providerTitle: PROVIDER_BY_ID.get(t.provider)?.title ?? t.provider, emulated: t.emulated, manual: t.manual,
    qrPayload: t.qrPayload, rrn: t.rrn, authCode: t.authCode, maskedPan: t.maskedPan, cardBrand: t.cardBrand, slipText: t.slipText,
    message: t.message, expiresAt: t.expiresAt?.toISOString() ?? null, createdAt: t.createdAt.toISOString(), receiptId: t.receiptId,
  };
}

/** Записать ответ провайдера. Операция, которая уже закончилась, не перезаписывается (опросы идут параллельно). */
export async function applyState(id: string, s: TxState, client: Tx = db): Promise<PaymentTransaction> {
  const cur = await client.paymentTransaction.findUniqueOrThrow({ where: { id } });
  if (isFinal(cur.status)) return cur;
  const final = isFinal(s.status);
  const raw = { ...asRecord(cur.raw), ...(s.raw ?? {}) };
  await client.paymentTransaction.updateMany({
    where: { id, status: "PENDING" },
    data: {
      status: s.status as PaymentTxStatus, ...(final ? { finishedAt: new Date() } : {}),
      ...(s.providerTxId !== undefined ? { providerTxId: s.providerTxId } : {}), ...(s.rrn !== undefined ? { rrn: s.rrn } : {}), ...(s.authCode !== undefined ? { authCode: s.authCode } : {}),
      ...(s.maskedPan !== undefined ? { maskedPan: s.maskedPan } : {}), ...(s.cardBrand !== undefined ? { cardBrand: s.cardBrand } : {}), ...(s.slipText !== undefined ? { slipText: s.slipText } : {}),
      ...(s.qrPayload !== undefined ? { qrPayload: s.qrPayload } : {}), ...(s.message !== undefined ? { message: s.message?.slice(0, 300) ?? null } : {}),
      raw: raw as Prisma.InputJsonValue,
    },
  });
  return client.paymentTransaction.findUniqueOrThrow({ where: { id } });
}

/** Обновить ожидающий платёж: спросить провайдера, при истечении времени — отменить. Сбой связи не меняет статус: касса спросит снова. */
export async function refreshPayment(row: PaymentTransaction, now: () => Date = () => new Date()): Promise<PaymentTransaction> {
  if (row.status !== "PENDING" || row.kind !== "PAYMENT" || row.manual) return row;
  const pay = await loadOutletPay(row.outletId);
  const adapter = adapterFor(pay, row.provider, now);
  if (!adapter) return applyState(row.id, { status: "ERROR", message: "Провайдер платежей больше не настроен" });
  const snap = snapshotOf(row);
  try {
    if (row.expiresAt && now().getTime() >= row.expiresAt.getTime()) {
      // Время вышло. Если покупатель успел оплатить в последний момент, банк вернёт оплату — тогда принимаем её.
      const c = await adapter.cancel(snap).catch(() => null);
      if (c?.status === "APPROVED") return applyState(row.id, c);
      return applyState(row.id, { status: "EXPIRED", message: row.channel === "SBP" ? "Время оплаты по QR вышло" : "Терминал не ответил вовремя" });
    }
    const s = await adapter.status(snap);
    return s.status === "PENDING" && !s.raw && s.message === undefined ? row : applyState(row.id, s);
  } catch (e) {
    if (e instanceof NotConnectedError) return applyState(row.id, { status: "ERROR", message: e.message });
    return row;
  }
}

