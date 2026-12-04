import { db } from "../../db";
import { audit } from "../../audit";
import { assertPerm, type AuthCtx } from "../../auth/context";
import { conflict, notFound } from "../../errors";
import { serialize } from "../common";
import { formatSku, NO_CATEGORY_PREFIX, normalizePrefix, suggestPrefix } from "@/lib/catalog/sku";

/**
 * Присвоение артикулов. Счётчик — строка SkuCounter на префикс, инкремент одним UPSERT,
 * поэтому две кассы/вкладки одновременно не получат один номер. При первом обращении к
 * префиксу счётчик стартует с наибольшего уже занятого номера этого префикса.
 */
async function bumpCounter(prefix: string): Promise<number> {
  const like = `${prefix}-%`;
  const rows = await db.$queryRaw<{ value: number }[]>`
    INSERT INTO "SkuCounter" ("prefix", "value", "updatedAt")
    VALUES (${prefix}, COALESCE((SELECT MAX(CAST(SUBSTRING("sku" FROM '-([0-9]+)$') AS INTEGER)) FROM "Product" WHERE "sku" LIKE ${like} AND "sku" ~ '-[0-9]{1,9}$'), 0) + 1, now())
    ON CONFLICT ("prefix") DO UPDATE SET "value" = "SkuCounter"."value" + 1, "updatedAt" = now()
    RETURNING "value"`;
  return Number(rows[0].value);
}

/** Префикс категории; если не задан — подобрать по названию и сохранить. */
export async function categoryPrefix(categoryId: string | null | undefined): Promise<string> {
  if (!categoryId) return NO_CATEGORY_PREFIX;
  const cat = await db.productCategory.findUnique({ where: { id: categoryId }, select: { id: true, name: true, skuPrefix: true } });
  if (!cat) return NO_CATEGORY_PREFIX;
  if (cat.skuPrefix) return cat.skuPrefix;
  for (let attempt = 0; attempt < 5; attempt++) {
    const taken = (await db.productCategory.findMany({ where: { skuPrefix: { not: null } }, select: { skuPrefix: true } })).map((c) => c.skuPrefix!);
    const prefix = suggestPrefix(cat.name, taken);
    const r = await db.productCategory.updateMany({ where: { id: cat.id, skuPrefix: null }, data: { skuPrefix: prefix } }).catch((e) => {
      if ((e as { code?: string }).code === "P2002") return null;
      throw e;
    });
    if (r === null) continue;
    if (r.count) return prefix;
    const again = await db.productCategory.findUnique({ where: { id: cat.id }, select: { skuPrefix: true } });
    if (again?.skuPrefix) return again.skuPrefix;
  }
  throw conflict("Не удалось подобрать префикс артикула категории");
}

/** Следующий свободный артикул для категории. */
export async function nextSku(categoryId: string | null | undefined): Promise<string> {
  const prefix = await categoryPrefix(categoryId);
  for (let i = 0; i < 50; i++) {
    const sku = formatSku(prefix, await bumpCounter(prefix));
    // Номер мог быть занят вручную введённым артикулом — тогда берём следующий.
    if (!(await db.product.findUnique({ where: { sku }, select: { id: true } }))) return sku;
  }
  throw conflict("Не удалось подобрать свободный артикул");
}

/** Подготовка префикса категории при сохранении: нормализация, автоподбор, запрет зарезервированного. */
export async function prepareCategoryPrefix(data: Record<string, unknown>, before: Record<string, unknown> | null) {
  let prefix = normalizePrefix(data.skuPrefix as string | null);
  if (!prefix && before?.skuPrefix) prefix = before.skuPrefix as string;
  if (prefix === NO_CATEGORY_PREFIX) throw conflict(`Префикс ${NO_CATEGORY_PREFIX} зарезервирован для товаров без категории`);
  if (!prefix) {
    const taken = (await db.productCategory.findMany({ where: { skuPrefix: { not: null }, ...(before?.id ? { id: { not: before.id as string } } : {}) }, select: { skuPrefix: true } })).map((c) => c.skuPrefix!);
    prefix = suggestPrefix(String(data.name ?? ""), taken);
  }
  if (await db.productCategory.findFirst({ where: { skuPrefix: prefix, ...(before?.id ? { id: { not: before.id as string } } : {}) }, select: { id: true } })) {
    throw conflict(`Префикс ${prefix} уже занят другой категорией`);
  }
  data.skuPrefix = prefix;
  return data;
}

/** Ведущие нули не образуют отдельный код для весовой этикетки. */
export async function assertUniquePlu(plu: string, exceptId?: string, tx: Pick<typeof db, "$queryRaw"> = db) {
  const clash = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Product"
    WHERE "pluCode" IS NOT NULL AND ltrim("pluCode", '0') = ltrim(${plu}::text, '0')
      AND (${exceptId ?? null}::text IS NULL OR "id" <> ${exceptId ?? null})
    LIMIT 1
  `;
  if (clash.length) throw conflict("Этот PLU уже назначен другому товару (ведущие нули не различаются)");
}

/** Подготовка артикула товара: пусто — присвоить новый; при правке пустое значение не стирает артикул. */
export async function prepareProductSku(data: Record<string, unknown>, before: Record<string, unknown> | null) {
  if (typeof data.pluCode === "string" && data.pluCode.length) await assertUniquePlu(data.pluCode, typeof before?.id === "string" ? before.id : undefined);
  const sku = typeof data.sku === "string" ? data.sku.trim() : null;
  if (sku) data.sku = sku;
  else if (before?.sku) data.sku = before.sku;
  else data.sku = await nextSku(data.categoryId as string | null);
  return data;
}

/**
 * Переприсвоить артикул по текущей категории (например, после переноса товара в другую категорию).
 * Прежний артикул сохраняется в prevSku, у складской позиции готовой продукции артикул меняется вместе с товаром.
 */
export async function reassignSku(ctx: AuthCtx, productId: string) {
  assertPerm(ctx, "assortment.edit");
  const p = await db.product.findUnique({ where: { id: productId }, include: { stockItem: { select: { id: true, sku: true } } } });
  if (!p) throw notFound("Товар не найден");
  const prefix = await categoryPrefix(p.categoryId);
  if (p.sku?.startsWith(`${prefix}-`)) throw conflict(`Артикул уже соответствует категории (${p.sku})`);
  const sku = await nextSku(p.categoryId);
  const row = await db.$transaction(async (tx) => {
    const updated = await tx.product.update({ where: { id: p.id }, data: { sku, prevSku: p.sku ?? p.prevSku } });
    if (p.stockItem && (p.stockItem.sku === p.sku || !p.stockItem.sku)) await tx.stockItem.update({ where: { id: p.stockItem.id }, data: { sku } });
    return updated;
  });
  await audit(ctx, "products.sku-reassigned", "products", p.id, { summary: `${p.name}: ${p.sku ?? "—"} → ${sku}`, before: { sku: p.sku }, after: { sku } });
  return serialize(row);
}
