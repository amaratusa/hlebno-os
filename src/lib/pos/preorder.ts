/**
 * Предзаказы: предоплата, сборка по фактическому весу и окончательный расчёт (54-ФЗ).
 * Все суммы — целые копейки, количество — тысячные доли (1 шт = 1000, 1 кг = 1000 г). Функции чистые.
 */
import { allocate, lineGross } from "./calc";

export type OrderPayStatus = "UNPAID" | "PARTIAL" | "PAID" | "REFUNDED";

export interface OrderLineCalc {
  name: string;
  productId?: string | null;
  priceKop: number;
  /** Заказано. */
  qtyMilli: number;
  /** Собрано фактически (после сборки). */
  packedQtyMilli?: number | null;
  isWeighted?: boolean;
  unit?: string;
}

export interface OrderTotals {
  /** Строки с пересчитанной суммой (до скидки). */
  lines: (OrderLineCalc & { qtyUsedMilli: number; grossKop: number })[];
  subtotalKop: number;
  discountKop: number;
  deliveryFeeKop: number;
  totalKop: number;
}

/** Количество, по которому считается сумма: фактическое, если заказ собран, иначе заказанное. */
export const usedQty = (l: Pick<OrderLineCalc, "qtyMilli" | "packedQtyMilli">) => (l.packedQtyMilli ?? l.qtyMilli);

/**
 * Сумма заказа. Скидка: фиксированная в копейках (не больше суммы товаров) либо процент в базисных пунктах (1% = 100) —
 * процент от промокода пересчитывается по фактическому весу.
 */
export function calcOrderTotals(lines: OrderLineCalc[], opts: { discountKop?: number; discountBp?: number | null; deliveryFeeKop?: number }): OrderTotals {
  const calc = lines.map((l) => {
    const qtyUsedMilli = usedQty(l);
    return { ...l, qtyUsedMilli, grossKop: lineGross(l.priceKop, qtyUsedMilli) };
  });
  const subtotalKop = calc.reduce((a, l) => a + l.grossKop, 0);
  const raw = opts.discountBp ? Math.round((subtotalKop * opts.discountBp) / 10000) : opts.discountKop ?? 0;
  const discountKop = Math.max(0, Math.min(raw, subtotalKop));
  const deliveryFeeKop = Math.max(0, opts.deliveryFeeKop ?? 0);
  return { lines: calc, subtotalKop, discountKop, deliveryFeeKop, totalKop: subtotalKop - discountKop + deliveryFeeKop };
}

/** Доставка бесплатна, если сумма заказа после скидки достигла порога зоны. */
export function deliveryFee(zone: { priceKop: number; freeFromKop?: number | null } | null, goodsAfterDiscountKop: number): number {
  if (!zone) return 0;
  if (zone.freeFromKop != null && zone.freeFromKop > 0 && goodsAfterDiscountKop >= zone.freeFromKop) return 0;
  return zone.priceKop;
}

export interface PayLedgerItem {
  kind: "PREPAYMENT" | "SETTLEMENT" | "REFUND";
  cashKop: number;
  cardKop: number;
  offsetKop?: number;
}

export interface OrderPayState {
  /** Принято предоплаты минус возвращено. */
  prepaidKop: number;
  prepaidCashKop: number;
  prepaidCardKop: number;
  /** Сколько ещё нужно принять (0, если оплачен или выдан). */
  remainingKop: number;
  /** Сколько предоплаты больше суммы заказа (вернуть при расчёте). */
  overpaymentKop: number;
  status: OrderPayStatus;
}

/** Состояние оплаты по журналу платежей. Закрытый (settled) заказ считается оплаченным полностью. */
export function orderPayState(totalKop: number, ledger: PayLedgerItem[], flags: { settled?: boolean; cancelled?: boolean; legacyPaid?: boolean } = {}): OrderPayState {
  let cash = 0, card = 0;
  for (const p of ledger) {
    if (p.kind === "PREPAYMENT") { cash += p.cashKop; card += p.cardKop; }
    else if (p.kind === "REFUND") { cash -= p.cashKop; card -= p.cardKop; }
  }
  const prepaidKop = cash + card;
  if (flags.settled) return { prepaidKop, prepaidCashKop: cash, prepaidCardKop: card, remainingKop: 0, overpaymentKop: 0, status: "PAID" };
  if (flags.cancelled) {
    const hadMoney = ledger.some((p) => p.kind === "PREPAYMENT");
    return { prepaidKop, prepaidCashKop: cash, prepaidCardKop: card, remainingKop: 0, overpaymentKop: 0, status: hadMoney && prepaidKop === 0 ? "REFUNDED" : prepaidKop > 0 ? "PARTIAL" : "UNPAID" };
  }
  // Заказ, отмеченный «оплачен» вручную без платежей на кассе (оплата на сайте, перевод): доплачивать нечего.
  if (flags.legacyPaid && prepaidKop === 0) return { prepaidKop, prepaidCashKop: cash, prepaidCardKop: card, remainingKop: 0, overpaymentKop: 0, status: "PAID" };
  const remainingKop = Math.max(0, totalKop - prepaidKop);
  const overpaymentKop = Math.max(0, prepaidKop - totalKop);
  const status: OrderPayStatus = prepaidKop <= 0 ? "UNPAID" : prepaidKop >= totalKop ? "PAID" : "PARTIAL";
  return { prepaidKop, prepaidCashKop: cash, prepaidCardKop: card, remainingKop, overpaymentKop, status };
}

/** Окончательный расчёт: сколько зачесть, сколько принять и сколько вернуть. */
export function settlementPlan(totalKop: number, prepaidKop: number): { offsetKop: number; dueKop: number; refundKop: number } {
  const offsetKop = Math.min(totalKop, Math.max(0, prepaidKop));
  return { offsetKop, dueKop: totalKop - offsetKop, refundKop: Math.max(0, prepaidKop - totalKop) };
}

/** Способ расчёта предоплатного чека (тег 1214): один чек на всю сумму заказа — «предоплата 100%», иначе «предоплата». */
export type PrepayMethod = "fullPrepayment" | "prepayment" | "advance";
export function prepayMethodFor(amountKop: number, orderTotalKop: number, alreadyPrepaidKop: number): PrepayMethod {
  return alreadyPrepaidKop === 0 && amountKop >= orderTotalKop ? "fullPrepayment" : "prepayment";
}

export interface FiscalLineDraft {
  productId: string | null;
  name: string;
  isWeighted: boolean;
  unit: string;
  qtyMilli: number;
  priceKop: number;
  discountKop: number;
  amountKop: number;
  /** Услуга (доставка) — тег 1212 = 4. */
  service?: boolean;
}

export const DELIVERY_LINE_NAME = "Доставка";

/**
 * Позиции чека по заказу. Скидка разнесена по товарам (метод наибольшего остатка), доставка — отдельной услугой.
 * Сумма строк точно равна сумме заказа.
 */
export function orderReceiptLines(lines: OrderLineCalc[], opts: { discountKop?: number; discountBp?: number | null; deliveryFeeKop?: number }): { lines: FiscalLineDraft[]; totals: OrderTotals } {
  const totals = calcOrderTotals(lines, opts);
  const share = allocate(totals.discountKop, totals.lines.map((l) => l.grossKop));
  const out: FiscalLineDraft[] = totals.lines
    .map((l, i) => ({
      productId: l.productId ?? null, name: l.name, isWeighted: !!l.isWeighted, unit: l.unit ?? (l.isWeighted ? "кг" : "шт"), qtyMilli: l.qtyUsedMilli,
      priceKop: l.priceKop, discountKop: share[i], amountKop: l.grossKop - share[i],
    }))
    .filter((l) => l.qtyMilli > 0 && l.amountKop > 0);
  if (totals.deliveryFeeKop > 0) out.push({ productId: null, name: DELIVERY_LINE_NAME, isWeighted: false, unit: "шт", qtyMilli: 1000, priceKop: totals.deliveryFeeKop, discountKop: 0, amountKop: totals.deliveryFeeKop, service: true });
  return { lines: out, totals };
}

/**
 * Позиции предоплатного чека (и чека возврата предоплаты). Ровно на всю сумму заказа — позиции заказа целиком
 * («предоплата 100%»). Иначе сумма разносится по позициям пропорционально их стоимости, чтобы сумма позиций
 * равнялась принятым (возвращаемым) деньгам. Если разнести не на что — одна позиция с названием fallbackName.
 */
export function prepaymentReceiptLines(orderLines: FiscalLineDraft[], amountKop: number, fallbackName = "Предоплата по заказу"): FiscalLineDraft[] {
  const total = orderLines.reduce((a, l) => a + l.amountKop, 0);
  if (amountKop === total && total > 0) return orderLines;
  const share = allocate(amountKop, orderLines.map((l) => l.amountKop));
  const out = orderLines.map((l, i) => ({ ...l, discountKop: 0, amountKop: share[i] })).filter((l) => l.amountKop > 0);
  if (out.length) return out;
  return [{ productId: null, name: fallbackName, isWeighted: false, unit: "шт", qtyMilli: 1000, priceKop: amountKop, discountKop: 0, amountKop }];
}

/** Возврат предоплаты: сначала на карту (не больше принятого картой за вычетом прошлых возвратов), остальное наличными. */
export function prepayRefundSplit(refundKop: number, prepaidCardKop: number): { cardKop: number; cashKop: number } {
  const cardKop = Math.min(refundKop, Math.max(0, prepaidCardKop));
  return { cardKop, cashKop: refundKop - cardKop };
}

/** Граммы из ввода кассира («318», «0,318 кг» не поддерживаются): целое число 0–100000. */
export function parsePackedGrams(v: string): number | null {
  const s = v.trim().replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Math.round(Number(s));
  return n >= 0 && n <= 100_000 ? n : null;
}
