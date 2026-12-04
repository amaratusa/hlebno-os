import { db } from "../../db";
import { AppError } from "../../errors";
import { assertUniquePlu } from "./sku";
import { formatSku, NO_CATEGORY_PREFIX, parseSku, pluFromLegacy, suggestPrefix } from "@/lib/catalog/sku";

/** Префиксы демо-категорий (остальным подбираются по названию). */
export const DEMO_PREFIXES: Record<string, string> = {
  "Ремесленный хлеб": "ХЛ", "Выпечка": "ВЫП", "Пироги": "ПИР", "Киши": "КШ", "Кулинария": "КУЛ", "Сэндвичи": "СЭН",
  "Кондитерские изделия": "КОН", "Сыры": "СЫР", "Молочная продукция": "МОЛ", "Рыба": "РЫБ", "Мясная гастрономия": "МЯС",
  "Напитки": "НАП", "Подарочные наборы": "ПОД", "Кофе": "КФ", "Хлеб": "ХЛ",
};

/**
 * Перевод товаров на артикулы категорий (повторный запуск ничего не меняет):
 * 1) категориям без префикса — префикс; 2) товарам без артикула или с артикулом не в формате ПРЕФИКС-0001 —
 * новый артикул по порядку создания, прежний код → prevSku, цифровой прежний код → pluCode (для весов);
 * 3) складской позиции готовой продукции — тот же артикул; 4) счётчики префиксов — по наибольшему номеру.
 */
export async function backfillSkus(log: (s: string) => void = () => {}) {
  const cats = await db.productCategory.findMany({ orderBy: [{ sortOrder: "asc" }, { name: "asc" }] });
  const taken = new Set(cats.map((c) => c.skuPrefix).filter((x): x is string => !!x));
  const prefixOf = new Map<string, string>();
  for (const c of cats) {
    let p = c.skuPrefix;
    if (!p) {
      const want = DEMO_PREFIXES[c.name];
      p = want && !taken.has(want) ? want : suggestPrefix(c.name, taken);
      await db.productCategory.update({ where: { id: c.id }, data: { skuPrefix: p } });
      taken.add(p);
      log(`Категория «${c.name}»: префикс ${p}`);
    }
    prefixOf.set(c.id, p);
  }
  const products = await db.product.findMany({ include: { stockItem: { select: { id: true, sku: true } }, category: { select: { sortOrder: true } } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  // Артикул нового формата — префикс одной из категорий (или ТОВ) и не меньше 4 цифр; DEMO-001 и 00013 — старые коды.
  const known = new Set([...taken, NO_CATEGORY_PREFIX]);
  const current = (sku: string | null) => {
    const s = parseSku(sku);
    return s && known.has(s.prefix) && /-\d{4,}$/.test(sku!) ? s : null;
  };
  const max = new Map<string, number>();
  for (const p of products) {
    const s = current(p.sku);
    if (s) max.set(s.prefix, Math.max(max.get(s.prefix) ?? 0, s.n));
  }
  const todo = products.filter((p) => !current(p.sku)).sort((a, b) => (a.category?.sortOrder ?? 1e9) - (b.category?.sortOrder ?? 1e9));
  const changed: { name: string; from: string | null; to: string }[] = [];
  for (const p of todo) {
    const prefix = p.categoryId ? prefixOf.get(p.categoryId) ?? NO_CATEGORY_PREFIX : NO_CATEGORY_PREFIX;
    let n = max.get(prefix) ?? 0;
    let sku: string;
    do { n++; sku = formatSku(prefix, n); } while (products.some((x) => x.sku === sku));
    max.set(prefix, n);
    await db.$transaction(async (tx) => {
      let plu = p.pluCode ?? pluFromLegacy(p.sku);
      if (plu && !p.pluCode) {
        try { await assertUniquePlu(plu, p.id, tx); } catch (error) {
          if (!(error instanceof AppError) || error.status !== 409) throw error;
          log(`Прежний код товара «${p.name}» не назначен как PLU: требуется ручная сверка`);
          plu = null;
        }
      }
      await tx.product.update({ where: { id: p.id }, data: { sku, prevSku: p.prevSku ?? p.sku, pluCode: plu } });
      if (p.stockItem && (!p.stockItem.sku || p.stockItem.sku === p.sku)) await tx.stockItem.update({ where: { id: p.stockItem.id }, data: { sku } });
    });
    changed.push({ name: p.name, from: p.sku, to: sku });
    log(`${p.name}: ${p.sku ?? "—"} → ${sku}`);
  }
  for (const [prefix, value] of max) {
    await db.$executeRaw`INSERT INTO "SkuCounter" ("prefix", "value", "updatedAt") VALUES (${prefix}, ${value}, now())
      ON CONFLICT ("prefix") DO UPDATE SET "value" = GREATEST("SkuCounter"."value", EXCLUDED."value"), "updatedAt" = now()`;
  }
  return { categories: cats.length, changed };
}
