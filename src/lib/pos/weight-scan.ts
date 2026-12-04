import { parseWeightBarcode } from "./calc";

export function canonicalPlu(value: string | null | undefined): string | null {
  return value && /^\d{1,6}$/.test(value) ? value.replace(/^0+(?=\d)/, "") : null;
}

type Item = { id: string; sku: string | null; pluCode?: string | null; barcode: string | null };

export function resolveWeightScan<T extends Item>(code: string, products: readonly T[]):
  | { kind: "not-weight" | "not-found" | "ambiguous" }
  | { kind: "found"; product: T; grams: number } {
  const label = parseWeightBarcode(code);
  if (!label) return { kind: "not-weight" };
  const rawPlu = label.productCode.slice(2);
  const plu = canonicalPlu(rawPlu);
  const explicit = products.filter((p) => canonicalPlu(p.pluCode) === plu);
  const full = products.filter((p) => p.barcode === code);
  const strong = new Map([...explicit, ...full].map((p) => [p.id, p]));
  if (strong.size > 1) return { kind: "ambiguous" };
  const winner = strong.values().next().value;
  if (winner) return { kind: "found", product: winner, grams: label.grams };

  // Старые этикетки: обращаемся к артикулу и короткому штрихкоду только без явного PLU.
  const legacy = new Map(products.filter((p) => [p.sku, p.barcode].some((id) =>
    id && (id === label.productCode || canonicalPlu(id) === plu),
  )).map((p) => [p.id, p]));
  if (legacy.size > 1) return { kind: "ambiguous" };
  const fallback = legacy.values().next().value;
  return fallback ? { kind: "found", product: fallback, grams: label.grams } : { kind: "not-found" };
}
