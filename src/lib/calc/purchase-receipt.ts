/** Для обычной приёмки и ЭДО: не закрываем заявку, пока есть хоть одна недопоставка. */
export function isPurchaseReceiptComplete(lines: Iterable<{ qtyMilli: number; receivedMilli: number }>): boolean {
  const planned = [...lines];
  return planned.length > 0 && planned.every((line) => line.receivedMilli >= line.qtyMilli);
}
