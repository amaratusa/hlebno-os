/** Сопоставление строк УПД с номенклатурой склада и заявкой поставщику, расчёт расхождений. Чистые функции без обращения к БД. */

export function normalizeName(s: string): string {
  return s.toLowerCase().replace(/ё/g, "е").replace(/[«»"'`()[\]{}.,;:!?*+\-–—/\\]/g, " ").replace(/\s+/g, " ").trim();
}

/** Ключи для запоминания соответствий: по коду продавца (если есть) и по названию. */
export function lineKeys(code: string | null | undefined, name: string): string[] {
  const keys: string[] = [];
  if (code && code.trim()) keys.push(`code:${code.trim().toLowerCase()}`);
  keys.push(`name:${normalizeName(name)}`);
  return keys;
}

const UNIT_GROUPS: Record<string, { base: string; factor: number }> = {
  "кг": { base: "mass", factor: 1000 }, "г": { base: "mass", factor: 1 },
  "л": { base: "vol", factor: 1000 }, "мл": { base: "vol", factor: 1 },
  "шт": { base: "pcs", factor: 1 }, "упак": { base: "pack", factor: 1 },
};
const normUnit = (u: string) => u.toLowerCase().replace(/\./g, "").trim();

/** Во сколько раз единица документа больше единицы склада (1 кг → г = 1000). null — единицы несовместимы. */
export function unitFactor(docUnit: string, itemUnit: string): number | null {
  const a = UNIT_GROUPS[normUnit(docUnit)];
  const b = UNIT_GROUPS[normUnit(itemUnit)];
  if (!a || !b) return normUnit(docUnit) === normUnit(itemUnit) ? 1 : null;
  if (a.base !== b.base) return null;
  return a.factor / b.factor;
}

/** Количество и цена строки УПД, пересчитанные в единицы позиции склада. */
export function toItemUnits(line: { qtyMilli: number; priceKop: number; unit: string }, itemUnit: string): { qtyMilli: number; priceKop: number } | null {
  const f = unitFactor(line.unit, itemUnit);
  if (f === null) return null;
  return { qtyMilli: Math.round(line.qtyMilli * f), priceKop: Math.round(line.priceKop / f) };
}

export interface ItemRef { id: string; name: string; unit: string }

/** Подсказки по названию: совпадение слов (без учёта порядка, регистра и ё). */
export function suggestItems(name: string, items: ItemRef[], limit = 3): ItemRef[] {
  const words = normalizeName(name).split(" ").filter((w) => w.length > 2);
  if (!words.length) return [];
  const scored = items
    .map((it) => {
      const n = normalizeName(it.name);
      const hit = words.filter((w) => n.includes(w)).length;
      const own = n.split(" ").filter((w) => w.length > 2);
      const back = own.filter((w) => words.some((x) => x.includes(w) || w.includes(x))).length;
      const score = hit / words.length + (own.length ? back / own.length : 0) / 2 + (n === normalizeName(name) ? 2 : 0);
      return { it, score, hit };
    })
    .filter((x) => x.hit > 0 && x.score >= 0.5)
    .sort((a, b) => b.score - a.score || a.it.name.localeCompare(b.it.name, "ru"));
  return scored.slice(0, limit).map((x) => x.it);
}

export type DiscrepancyKind = "unmapped" | "unit" | "qty" | "price" | "extra" | "missing" | "total" | "warning";
export interface Discrepancy { kind: DiscrepancyKind; lineNo?: number; message: string; blocking: boolean }

export interface CmpDocLine { lineNo: number; name: string; unit: string; qtyMilli: number; priceKop: number; stockItemId: string | null; itemUnit: string | null }
export interface CmpOrderLine { itemId: string; itemName: string; qtyMilli: number; receivedMilli: number; priceKop: number }

const rub = (kop: number) => `${(kop / 100).toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₽`;
const qtyText = (milli: number) => (milli / 1000).toLocaleString("ru-RU", { maximumFractionDigits: 3 });

/**
 * Расхождения УПД с заявкой. «Блокирующие» не дают создать приёмку без явного подтверждения: строка не сопоставлена,
 * несовместимые единицы. Остальные (количество, цена, лишние и недопоставленные позиции) показываются для решения человеком.
 */
export function compareDocument(doc: CmpDocLine[], order: CmpOrderLine[] | null, orderTotalKop?: number, docTotalKop?: number): Discrepancy[] {
  const out: Discrepancy[] = [];
  const used = new Set<string>();
  for (const l of doc) {
    if (!l.stockItemId || !l.itemUnit) { out.push({ kind: "unmapped", lineNo: l.lineNo, blocking: true, message: `Строка ${l.lineNo} «${l.name}»: не сопоставлена с позицией склада.` }); continue; }
    const conv = toItemUnits(l, l.itemUnit);
    if (!conv) { out.push({ kind: "unit", lineNo: l.lineNo, blocking: true, message: `Строка ${l.lineNo} «${l.name}»: единица «${l.unit}» несовместима с «${l.itemUnit}» на складе.` }); continue; }
    if (!order) continue;
    const ol = order.find((o) => o.itemId === l.stockItemId && !used.has(o.itemId));
    if (!ol) { out.push({ kind: "extra", lineNo: l.lineNo, blocking: false, message: `Строка ${l.lineNo} «${l.name}»: этой позиции нет в заявке.` }); continue; }
    used.add(ol.itemId);
    const remaining = ol.qtyMilli - ol.receivedMilli;
    if (conv.qtyMilli !== remaining) out.push({ kind: "qty", lineNo: l.lineNo, blocking: false, message: `«${l.name}»: в УПД ${qtyText(conv.qtyMilli)} ${l.itemUnit}, по заявке к приёмке ${qtyText(remaining)}.` });
    if (Math.abs(conv.priceKop - ol.priceKop) >= 1) out.push({ kind: "price", lineNo: l.lineNo, blocking: false, message: `«${l.name}»: цена в УПД ${rub(conv.priceKop)}, в заявке ${rub(ol.priceKop)}.` });
  }
  if (order) for (const o of order) if (!used.has(o.itemId) && o.qtyMilli - o.receivedMilli > 0) out.push({ kind: "missing", blocking: false, message: `«${o.itemName}» есть в заявке (${qtyText(o.qtyMilli - o.receivedMilli)}), но нет в УПД.` });
  if (order && orderTotalKop !== undefined && docTotalKop !== undefined && orderTotalKop !== docTotalKop) out.push({ kind: "total", blocking: false, message: `Сумма УПД ${rub(docTotalKop)}, сумма заявки ${rub(orderTotalKop)}.` });
  return out;
}
