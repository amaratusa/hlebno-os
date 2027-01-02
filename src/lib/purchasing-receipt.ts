/** Приёмка заявки на клиенте: в API нет статуса «частично принята», считаем по строкам. */

export interface ReceiptQty {
  qtyMilli: number;
  receivedMilli: number;
}

/** Целые тысячи — без дробной части, остаток — через запятую (9 000 → «9», 2 500 → «2,5»). */
export function formatReceiptAmount(milli: number): string {
  const sign = milli < 0 ? "-" : "";
  const abs = Math.abs(Math.trunc(milli));
  const whole = Math.trunc(abs / 1000);
  const frac = abs % 1000;
  if (frac === 0) return `${sign}${whole}`;
  const digits = String(frac).padStart(3, "0").replace(/0+$/, "");
  return `${sign}${whole},${digits}`;
}

export function receivedOfLabel(receivedMilli: number, qtyMilli: number, unit: string): string {
  return `принято ${formatReceiptAmount(receivedMilli)} из ${formatReceiptAmount(qtyMilli)} ${unit}`;
}

/** Часть строк уже принята, заявка ещё не закрыта полностью. */
export function isPartialPurchaseReceipt(lines: ReceiptQty[], status?: string): boolean {
  if (status === "RECEIVED" || status === "CANCELLED" || status === "DRAFT") return false;
  if (!lines.length) return false;
  const any = lines.some((l) => l.receivedMilli > 0);
  const complete = lines.every((l) => l.qtyMilli > 0 && l.receivedMilli >= l.qtyMilli);
  return any && !complete;
}
