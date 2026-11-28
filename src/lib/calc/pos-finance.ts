/**
 * Разнесение итогов кассовой смены по счетам: чистые функции для проводок в финансы.
 * Наличные и карта — после возвратов; внесения и изъятия в выручку не входят.
 */
import type { CashOpLite, ShiftReceiptLite, ShiftTotals } from "@/lib/pos/calc";
import { shiftTotals } from "@/lib/pos/calc";

export type PosFinanceModeCode = "SHIFT" | "DAY";

export interface RevenueSplit {
  cashKop: number;
  cardKop: number;
  netKop: number;
}

/** Чистая выручка смены (или дня) по видам оплаты: продажи минус возвраты. */
export function netRevenueSplit(receipts: ShiftReceiptLite[]): RevenueSplit {
  return splitFromTotals(shiftTotals(0, receipts, []));
}

/**
 * Движение денег по способам оплаты для переноса в финансы. Предоплаты входят в деньги (они лежат в кассе и на эквайринге)
 * в день получения; при окончательном расчёте в деньги входит только доплата, зачтённая предоплата второй раз не считается.
 * netKop — выручка по чекам (аванс в неё не входит).
 */
export function splitFromTotals(t: Pick<ShiftTotals, "salesCashKop" | "refundsCashKop" | "salesCardKop" | "refundsCardKop" | "netKop"> & Partial<Pick<ShiftTotals, "prepaymentsCashKop" | "prepaymentsCardKop" | "prepayRefundsCashKop" | "prepayRefundsCardKop">>): RevenueSplit {
  return {
    cashKop: t.salesCashKop + (t.prepaymentsCashKop ?? 0) - t.refundsCashKop - (t.prepayRefundsCashKop ?? 0),
    cardKop: t.salesCardKop + (t.prepaymentsCardKop ?? 0) - t.refundsCardKop - (t.prepayRefundsCardKop ?? 0),
    netKop: t.netKop,
  };
}

/** Сложить итоги нескольких смен (режим «по дням»). */
export function mergeSplits(parts: RevenueSplit[]): RevenueSplit {
  return parts.reduce((a, b) => ({ cashKop: a.cashKop + b.cashKop, cardKop: a.cardKop + b.cardKop, netKop: a.netKop + b.netKop }), { cashKop: 0, cardKop: 0, netKop: 0 });
}

export function cashOpsTransfers(ops: CashOpLite[]): { inKop: number; outKop: number } {
  let inKop = 0, outKop = 0;
  for (const o of ops) {
    if (o.type === "CASH_IN") inKop += o.amountKop;
    else outKop += o.amountKop;
  }
  return { inKop, outKop };
}

/** Ключи идемпотентности автопроводок. */
export const POS_FIN_SOURCE = {
  SHIFT: "POS_SHIFT",
  DAY: "POS_DAY",
  CASH: "POS_CASH",
  WRITE_OFF: "WRITE_OFF",
} as const;

export function revenueHash(mode: PosFinanceModeCode, key: string, tender: "cash" | "card"): string {
  return mode === "SHIFT" ? `pos-rev:shift:${key}:${tender}` : `pos-rev:day:${key}:${tender}`;
}

export function cashOpHash(opId: string): string {
  return `pos-cash:${opId}`;
}

export function writeOffHash(actId: string): string {
  return `write-off:${actId}`;
}

/** Дата смены для режима «по дням»: день закрытия в Europe/Moscow (YYYY-MM-DD). */
export function shiftBusinessDate(closedAt: Date | string, timeZone = "Europe/Moscow"): string {
  const d = typeof closedAt === "string" ? new Date(closedAt) : closedAt;
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(d);
  const y = parts.find((p) => p.type === "year")?.value;
  const m = parts.find((p) => p.type === "month")?.value;
  const day = parts.find((p) => p.type === "day")?.value;
  return `${y}-${m}-${day}`;
}

export function dayRevenueKey(outletId: string, date: string): string {
  return `${outletId}:${date}`;
}
