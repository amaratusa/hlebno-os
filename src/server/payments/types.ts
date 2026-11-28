import type { PaymentChannel, PaymentTxStatus } from "@/lib/pos/payments";

/** Настройки провайдера: несекретные поля и секреты (уже расшифрованные, живут только в памяти сервера). */
export interface AdapterConfig {
  config: Record<string, string>;
  secrets: Record<string, string>;
}

/** Операция так, как её видит провайдер: всё, что нужно, чтобы продолжить, не помня прошлых вызовов. */
export interface TxSnapshot {
  id: string;
  channel: PaymentChannel;
  kind: "PAYMENT" | "REFUND";
  amountKop: number;
  createdAt: Date;
  expiresAt: Date | null;
  providerTxId: string | null;
  raw: Record<string, unknown>;
  /** Для возврата: исходный платёж. */
  parent?: { id: string; providerTxId: string | null; rrn: string | null; amountKop: number; channel: PaymentChannel; raw: Record<string, unknown> };
}

/** Ответ провайдера. Заполняются только известные поля; секретов здесь не бывает. */
export interface TxState {
  status: PaymentTxStatus;
  providerTxId?: string | null;
  rrn?: string | null;
  authCode?: string | null;
  maskedPan?: string | null;
  cardBrand?: string | null;
  slipText?: string | null;
  qrPayload?: string | null;
  message?: string | null;
  /** Что добавить в служебные данные операции (без секретов). */
  raw?: Record<string, unknown>;
}

export interface TestResult { ok: boolean; message: string }

/**
 * Единый интерфейс провайдера платежей. Терминал: сумма уходит на терминал, результат возвращается как approved/declined/cancelled
 * с RRN, кодом авторизации, маской карты и текстом слипа; возврат и отмена — по RRN. СБП: динамический QR на каждый чек с суммой,
 * статус по опросу (или уведомлению банка), возврат по идентификатору операции.
 */
export interface PaymentAdapter {
  readonly id: string;
  readonly emulated: boolean;
  start(tx: TxSnapshot): Promise<TxState>;
  status(tx: TxSnapshot): Promise<TxState>;
  cancel(tx: TxSnapshot): Promise<TxState>;
  refund(tx: TxSnapshot): Promise<TxState>;
  test(): Promise<TestResult>;
}

/** Провайдер выбран, но драйвера для него ещё нет. */
export class NotConnectedError extends Error {
  constructor(message = "Провайдер не подключён: драйвер добавим после выбора банка") {
    super(message);
    this.name = "NotConnectedError";
  }
}
