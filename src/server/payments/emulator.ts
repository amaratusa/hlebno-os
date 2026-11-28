import { createHash } from "node:crypto";
import { emulatorOutcome, emulatorSbpLink, maskPan } from "@/lib/pos/payments";
import type { AdapterConfig, PaymentAdapter, TestResult, TxSnapshot, TxState } from "./types";

const num = (v: string | undefined, d: number, min: number, max: number) => {
  const n = Number(v);
  return v !== undefined && v !== "" && Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : d;
};
const digits = (seed: string, n: number) => {
  const h = createHash("sha256").update(seed).digest();
  let s = "";
  for (let i = 0; s.length < n; i++) s += String(h[i % h.length] % 10);
  return s.slice(0, n);
};
const nowMsk = (d: Date) => new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Moscow", dateStyle: "short", timeStyle: "medium" }).format(d);

/** Решение, которое кассир принимает кнопкой в эмуляторе («Клиент оплатил» / «Отклонить»). */
export type EmulatorDecision = "paid" | "declined";
export const decisionOf = (raw: Record<string, unknown>): EmulatorDecision | null => {
  const d = (raw.emulator as { decision?: EmulatorDecision } | undefined)?.decision;
  return d === "paid" || d === "declined" ? d : null;
};

function slip(tx: TxSnapshot, rrn: string, auth: string, pan: string, approved: boolean, when: Date) {
  return [
    "*** ЭМУЛЯТОР — НЕ НАСТОЯЩИЙ СЛИП ***",
    tx.kind === "REFUND" ? "ВОЗВРАТ" : "ОПЛАТА",
    `Сумма: ${(tx.amountKop / 100).toFixed(2)} RUB`,
    `Карта: ${pan}`,
    `RRN: ${rrn}`,
    approved ? `Код авторизации: ${auth}` : "ОТКАЗ",
    nowMsk(when),
  ].join("\n");
}

/**
 * Честный эмулятор банка для демо и тестов. Состояние не хранит: исход считается по операции (время, сумма, решение кассира).
 * Копейки суммы задают сценарий: …13 — отказ, …14 — ответа нет (оплата доживает до таймаута). Всё помечено «эмулятор».
 */
export class EmulatorProvider implements PaymentAdapter {
  readonly id = "emulator";
  readonly emulated = true;
  constructor(private cfg: AdapterConfig, private now: () => Date = () => new Date()) {}

  private get cardDelayMs() { return num(this.cfg.config.cardDelaySec, 3, 0, 30) * 1000; }
  private get sbpAutoMs() { return num(this.cfg.config.sbpAutoPaySec, 0, 0, 600) * 1000; }

  async start(tx: TxSnapshot): Promise<TxState> {
    const pid = `EMU-${tx.id.slice(-8).toUpperCase()}`;
    if (tx.channel === "SBP") return { status: "PENDING", providerTxId: pid, qrPayload: emulatorSbpLink(tx.id, tx.amountKop), message: "Покажите QR покупателю (эмулятор: оплатить можно кнопкой)" };
    return { status: "PENDING", providerTxId: pid, message: "Сумма отправлена на терминал (эмулятор)" };
  }

  async status(tx: TxSnapshot): Promise<TxState> {
    const age = this.now().getTime() - tx.createdAt.getTime();
    const decision = decisionOf(tx.raw);
    const out = emulatorOutcome(tx.amountKop);
    if (tx.channel === "SBP") {
      const auto = this.sbpAutoMs > 0 && age >= this.sbpAutoMs && out !== "timeout" ? (out === "decline" ? "declined" : "paid") : null;
      const d = decision ?? auto;
      if (d === "paid") return { status: "APPROVED", message: "Оплачено по СБП (эмулятор)", raw: { payerBank: "Эмулятор-банк", operationId: `A${digits(tx.id, 20)}` } };
      if (d === "declined") return { status: "DECLINED", message: "Покупатель отказался или банк отклонил (эмулятор)" };
      return { status: "PENDING" };
    }
    const due = age >= this.cardDelayMs;
    const d = decision ?? (due && out !== "timeout" ? (out === "decline" ? "declined" : "paid") : null);
    if (d === "paid") {
      const rrn = digits(`rrn${tx.id}`, 12), auth = digits(`auth${tx.id}`, 6), pan = maskPan("5555550000004444");
      return { status: "APPROVED", rrn, authCode: auth, maskedPan: pan, cardBrand: "Эмулятор", slipText: slip(tx, rrn, auth, pan, true, this.now()), message: "Одобрено (эмулятор)" };
    }
    if (d === "declined") {
      const rrn = digits(`rrn${tx.id}`, 12), pan = maskPan("5555550000004444");
      return { status: "DECLINED", rrn, maskedPan: pan, cardBrand: "Эмулятор", slipText: slip(tx, rrn, "", pan, false, this.now()), message: "Отказ банка: недостаточно средств (эмулятор)" };
    }
    return { status: "PENDING" };
  }

  async cancel(tx: TxSnapshot): Promise<TxState> {
    // Если покупатель успел оплатить, отмена не проходит: сообщаем реальный исход.
    const s = await this.status(tx);
    if (s.status === "APPROVED") return s;
    return { status: "CANCELLED", message: "Операция отменена (эмулятор)" };
  }

  async refund(tx: TxSnapshot): Promise<TxState> {
    if (emulatorOutcome(tx.amountKop) === "decline") return { status: "DECLINED", message: "Банк отклонил возврат (эмулятор)" };
    const pid = `EMU-R-${tx.id.slice(-8).toUpperCase()}`;
    if (tx.channel === "SBP") return { status: "APPROVED", providerTxId: pid, message: "Возврат по СБП выполнен (эмулятор)" };
    const rrn = digits(`rrn${tx.id}`, 12), auth = digits(`auth${tx.id}`, 6), pan = maskPan("5555550000004444");
    return { status: "APPROVED", providerTxId: pid, rrn: tx.parent?.rrn ?? rrn, authCode: auth, maskedPan: pan, cardBrand: "Эмулятор", slipText: slip(tx, tx.parent?.rrn ?? rrn, auth, pan, true, this.now()), message: "Возврат на карту выполнен (эмулятор)" };
  }

  async test(): Promise<TestResult> {
    return { ok: true, message: "Эмулятор отвечает. Это проверка самого эмулятора: настоящий банк и терминал не проверялись." };
  }
}
