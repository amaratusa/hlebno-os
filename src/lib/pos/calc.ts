/**
 * Кассовая арифметика ХЛЕБНО OS. Все суммы — целые копейки, количество — тысячные доли
 * (1 шт = 1000, 1 кг = 1000 г). Функции чистые: одинаково работают на кассе (браузер) и на сервере.
 */

export interface CartLineInput {
  productId: string | null;
  name: string;
  priceKop: number;
  qtyMilli: number;
  isWeighted?: boolean;
  unit?: string;
}

export interface PricedLine extends CartLineInput {
  /** Сумма строки до скидки. */
  grossKop: number;
  discountKop: number;
  /** К оплате по строке. */
  amountKop: number;
}

export interface Totals {
  lines: PricedLine[];
  subtotalKop: number;
  discountKop: number;
  totalKop: number;
}

/** Стоимость строки: цена × количество, округление до копейки (половина — вверх). */
export function lineGross(priceKop: number, qtyMilli: number): number {
  return Math.round((priceKop * qtyMilli) / 1000);
}

/**
 * Скидка на чек распределяется по строкам пропорционально сумме (метод наибольшего остатка),
 * чтобы сумма скидок по строкам точно совпала со скидкой на чек — это требование к фискальному чеку.
 */
export function priceCart(lines: CartLineInput[], discount: { percentBp?: number; kop?: number } = {}): Totals {
  const gross = lines.map((l) => lineGross(l.priceKop, l.qtyMilli));
  const subtotalKop = gross.reduce((a, b) => a + b, 0);
  let discountKop = 0;
  if (discount.kop && discount.kop > 0) discountKop = Math.min(discount.kop, subtotalKop);
  else if (discount.percentBp && discount.percentBp > 0) discountKop = Math.min(Math.round((subtotalKop * discount.percentBp) / 10000), subtotalKop);
  const share = allocate(discountKop, gross);
  const priced = lines.map((l, i) => ({ ...l, grossKop: gross[i], discountKop: share[i], amountKop: gross[i] - share[i] }));
  return { lines: priced, subtotalKop, discountKop, totalKop: subtotalKop - discountKop };
}

/** Распределить amount по весам weights без потери копеек. */
export function allocate(amount: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (amount <= 0 || sum <= 0) return weights.map(() => 0);
  const raw = weights.map((w) => (amount * w) / sum);
  const base = raw.map(Math.floor);
  let rest = amount - base.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => ({ i, f: r - Math.floor(r) })).sort((a, b) => b.f - a.f || a.i - b.i);
  for (const o of order) {
    if (rest <= 0) break;
    base[o.i]++;
    rest--;
  }
  return base;
}

/** Процент скидки в базисных пунктах (1% = 100). */
export function discountBp(subtotalKop: number, discountKop: number): number {
  if (subtotalKop <= 0) return 0;
  return Math.round((discountKop * 10000) / subtotalKop);
}

export interface PaymentInput {
  /** Сколько оплачено безналично (карта и СБП вместе). */
  cardKop: number;
  /** Из безналичных: сколько по СБП. */
  sbpKop?: number;
  /** Сколько наличных дал покупатель (для сдачи). */
  tenderedKop: number;
}

export interface PaymentSplit {
  cashKop: number;
  /** Безналичные (карта и СБП вместе): так их видит ККТ. */
  cardKop: number;
  /** Из безналичных: по СБП. */
  sbpKop: number;
  tenderedKop: number;
  changeKop: number;
  method: "CASH" | "CARD" | "SBP" | "MIXED";
}

/**
 * Разбор оплаты: карта — точная сумма, остаток — наличными. Сдача только с наличных.
 * Бросает ошибку с русским текстом, если денег не хватает.
 */
export function splitPayment(totalKop: number, p: PaymentInput): PaymentSplit {
  if (p.cardKop < 0 || p.tenderedKop < 0) throw new Error("Сумма оплаты не может быть отрицательной");
  const sbpKop = p.sbpKop ?? 0;
  if (sbpKop < 0 || sbpKop > p.cardKop) throw new Error("Сумма по СБП не может быть больше безналичной части");
  if (p.cardKop > totalKop) throw new Error("Безналичными нельзя оплатить больше суммы чека");
  const cashKop = totalKop - p.cardKop;
  if (cashKop > 0 && p.tenderedKop < cashKop) throw new Error(`Не хватает наличных: нужно ещё ${((cashKop - p.tenderedKop) / 100).toFixed(2)} ₽`);
  const tenderedKop = cashKop > 0 ? p.tenderedKop : 0;
  const changeKop = tenderedKop - cashKop;
  const method = p.cardKop === 0 ? "CASH" : cashKop > 0 ? "MIXED" : sbpKop === p.cardKop ? "SBP" : sbpKop === 0 ? "CARD" : "MIXED";
  return { cashKop, cardKop: p.cardKop, sbpKop, tenderedKop, changeKop, method };
}

/** Способ оплаты для продажи по итоговым деньгам: наличные, карта, СБП или смешанная. */
export function paymentMethodOf(m: { cashKop: number; cardKop: number; sbpKop: number }): "CASH" | "CARD" | "SBP" | "MIXED" {
  if (m.cardKop <= 0) return "CASH";
  if (m.cashKop > 0) return "MIXED";
  if (m.sbpKop >= m.cardKop) return "SBP";
  return m.sbpKop > 0 ? "MIXED" : "CARD";
}

/** Карта без СБП из безналичной суммы (карта и СБП хранятся вместе). */
export const cardOnlyKop = (m: { cardKop: number; sbpKop?: number }) => m.cardKop - (m.sbpKop ?? 0);

/**
 * Возврат по каналам: безналичная часть возвращается на ту же карту и в тот же СБП, что платили, остаток — наличными.
 * Сначала на карту (до оплаченного ею), затем по СБП, затем наличные.
 * cardKop в результате — карта без СБП; безналичные всего = cardKop + sbpKop.
 */
export function refundChannels(
  refundKop: number,
  original: { cardKop: number; sbpKop: number; cashKop: number },
  already: { cardKop: number; sbpKop: number } = { cardKop: 0, sbpKop: 0 },
): { cardKop: number; sbpKop: number; cashKop: number } {
  const cardLeft = Math.max(0, original.cardKop - original.sbpKop - (already.cardKop - already.sbpKop));
  const sbpLeft = Math.max(0, original.sbpKop - already.sbpKop);
  const card = Math.min(refundKop, cardLeft);
  const sbp = Math.min(refundKop - card, sbpLeft);
  return { cardKop: card, sbpKop: sbp, cashKop: refundKop - card - sbp };
}

/** Возврат идёт теми же способами, что и оплата: сначала на карту (не больше оплаченного картой), остальное наличными. */
export function refundSplit(refundKop: number, original: { cardKop: number; cashKop: number }, alreadyRefundedCardKop = 0): { cardKop: number; cashKop: number } {
  const cardLeft = Math.max(0, original.cardKop - alreadyRefundedCardKop);
  const cardKop = Math.min(refundKop, cardLeft);
  return { cardKop, cashKop: refundKop - cardKop };
}

export interface ShiftReceiptLite {
  type: "SALE" | "REFUND";
  status: "PENDING" | "FISCALIZED" | "FAILED" | "CANCELLED";
  totalKop: number;
  cashKop: number;
  /** Безналичные: карта и СБП вместе. */
  cardKop: number;
  /** Из безналичных: по СБП. */
  sbpKop?: number;
  discountKop: number;
  /** Назначение чека; без поля — обычная продажа или возврат. */
  payKind?: "SALE" | "PREPAYMENT" | "SETTLEMENT" | "PREPAY_REFUND";
  /** Зачтено предоплаты (только окончательный расчёт). */
  prepaidOffsetKop?: number;
}

export interface CashOpLite {
  type: "CASH_IN" | "CASH_OUT";
  amountKop: number;
}

export interface ShiftTotals {
  salesCount: number;
  salesKop: number;
  salesCashKop: number;
  /** Безналичные продажи (карта и СБП вместе): в финансы уходят одной суммой. Карта без СБП = salesCardKop − salesSbpKop. */
  salesCardKop: number;
  salesSbpKop: number;
  discountKop: number;
  refundsCount: number;
  refundsKop: number;
  refundsCashKop: number;
  refundsCardKop: number;
  refundsSbpKop: number;
  cashInKop: number;
  cashOutKop: number;
  /** Выручка за вычетом возвратов. */
  netKop: number;
  /** Сколько наличных должно быть в ящике. */
  expectedCashKop: number;
  pendingCount: number;
  cancelledCount: number;
  averageKop: number;
  /** Предоплаты (авансы) за смену: принятые деньги, не выручка. */
  prepaymentsCount: number;
  prepaymentsKop: number;
  prepaymentsCashKop: number;
  prepaymentsCardKop: number;
  prepaymentsSbpKop: number;
  /** Возвраты предоплат (отмена заказа, переплата при сборке). */
  prepayRefundsCount: number;
  prepayRefundsKop: number;
  prepayRefundsCashKop: number;
  prepayRefundsCardKop: number;
  prepayRefundsSbpKop: number;
  /** Окончательные расчёты по заказам: сколько предоплаты зачтено в выручку. */
  settlementsCount: number;
  prepaidOffsetKop: number;
}

/** Итоги смены (X- и Z-отчёт). Аннулированные чеки не учитываются, неотправленные в ККТ — учитываются и считаются отдельно. */
export function shiftTotals(openingCashKop: number, receipts: ShiftReceiptLite[], cashOps: CashOpLite[]): ShiftTotals {
  const t: ShiftTotals = {
    salesCount: 0, salesKop: 0, salesCashKop: 0, salesCardKop: 0, salesSbpKop: 0, discountKop: 0,
    refundsCount: 0, refundsKop: 0, refundsCashKop: 0, refundsCardKop: 0, refundsSbpKop: 0,
    cashInKop: 0, cashOutKop: 0, netKop: 0, expectedCashKop: 0, pendingCount: 0, cancelledCount: 0, averageKop: 0,
    prepaymentsCount: 0, prepaymentsKop: 0, prepaymentsCashKop: 0, prepaymentsCardKop: 0, prepaymentsSbpKop: 0,
    prepayRefundsCount: 0, prepayRefundsKop: 0, prepayRefundsCashKop: 0, prepayRefundsCardKop: 0, prepayRefundsSbpKop: 0, settlementsCount: 0, prepaidOffsetKop: 0,
  };
  for (const r of receipts) {
    if (r.status === "CANCELLED") { t.cancelledCount++; continue; }
    if (r.status !== "FISCALIZED") t.pendingCount++;
    if (r.payKind === "PREPAYMENT") {
      // Аванс: деньги в кассе есть, выручки ещё нет.
      t.prepaymentsCount++; t.prepaymentsKop += r.totalKop; t.prepaymentsCashKop += r.cashKop; t.prepaymentsCardKop += r.cardKop; t.prepaymentsSbpKop += r.sbpKop ?? 0;
    } else if (r.payKind === "PREPAY_REFUND") {
      t.prepayRefundsCount++; t.prepayRefundsKop += r.totalKop; t.prepayRefundsCashKop += r.cashKop; t.prepayRefundsCardKop += r.cardKop; t.prepayRefundsSbpKop += r.sbpKop ?? 0;
    } else if (r.type === "SALE") {
      if (r.payKind === "SETTLEMENT") { t.settlementsCount++; t.prepaidOffsetKop += r.prepaidOffsetKop ?? 0; }
      t.salesCount++; t.salesKop += r.totalKop; t.salesCashKop += r.cashKop; t.salesCardKop += r.cardKop; t.salesSbpKop += r.sbpKop ?? 0; t.discountKop += r.discountKop;
    } else {
      t.refundsCount++; t.refundsKop += r.totalKop; t.refundsCashKop += r.cashKop; t.refundsCardKop += r.cardKop; t.refundsSbpKop += r.sbpKop ?? 0;
    }
  }
  for (const o of cashOps) {
    if (o.type === "CASH_IN") t.cashInKop += o.amountKop;
    else t.cashOutKop += o.amountKop;
  }
  t.netKop = t.salesKop - t.refundsKop;
  t.expectedCashKop = openingCashKop + t.salesCashKop + t.prepaymentsCashKop - t.refundsCashKop - t.prepayRefundsCashKop + t.cashInKop - t.cashOutKop;
  t.averageKop = t.salesCount ? Math.round(t.salesKop / t.salesCount) : 0;
  return t;
}

/**
 * Весовой штрихкод EAN-13 с префиксом 20–29: 2X PPPPP WWWWW C, где PPPPP — код товара, WWWWW — вес в граммах.
 * Возвращает код товара (первые 7 цифр) и вес, либо null, если это не весовой код.
 */
export function parseWeightBarcode(code: string): { productCode: string; grams: number } | null {
  if (!/^2\d{12}$/.test(code)) return null;
  if (!eanValid(code)) return null;
  const grams = Number(code.slice(7, 12));
  if (!grams) return null;
  return { productCode: code.slice(0, 7), grams };
}

/** Проверка контрольной цифры EAN-8/EAN-13. */
export function eanValid(code: string): boolean {
  if (!/^\d{8}$|^\d{13}$/.test(code)) return false;
  const digits = code.split("").map(Number);
  const check = digits.pop()!;
  const sum = digits.reverse().reduce((a, d, i) => a + d * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

/** E-mail или телефон для электронного чека (54-ФЗ, тег 1008). Телефон приводится к +7XXXXXXXXXX. */
export function normalizeContact(v: string): string | null {
  const s = v.trim();
  if (!s) return null;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return s.toLowerCase();
  const d = s.replace(/\D/g, "");
  if (d.length === 11 && (d.startsWith("7") || d.startsWith("8"))) return `+7${d.slice(1)}`;
  if (d.length === 10 && d.startsWith("9")) return `+7${d}`;
  return null;
}

/** Смена ККТ не может длиться больше 24 часов (требование ФН). */
export const SHIFT_MAX_MS = 24 * 3600 * 1000;
export function shiftExpired(openedAt: Date | string, now = Date.now()): boolean {
  return now - new Date(openedAt).getTime() >= SHIFT_MAX_MS;
}
