import { db } from "../../db";
import { assertPerm, can, type AuthCtx } from "../../auth/context";
import { conflict } from "../../errors";
import { serialize } from "../common";
import type { ResourceDef } from "../resource";
import { costOf, recipeInclude } from "./recipes";
import { marginBp, markupBp } from "@/lib/calc/recipe";
import { productCategorySchema, productSchema } from "@/lib/schemas-ops";
import { prepareCategoryPrefix, prepareProductSku } from "./sku";

export const productCategoryDef: ResourceDef = {
  key: "product-categories", model: "productCategory", label: "Категория", titleField: "name", schema: productCategorySchema,
  view: ["assortment.view", "sales.view", "orders.view"], edit: "assortment.edit", orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  include: { _count: { select: { products: true } } },
  // Префикс артикулов: пусто — подбирается по названию; смена префикса не трогает уже выданные артикулы.
  prepare: (_ctx, data, before) => prepareCategoryPrefix(data, before),
  beforeDelete: async (_c, row) => {
    if (await db.product.count({ where: { categoryId: row.id as string } })) throw conflict("В категории есть товары");
  },
};

export const productDef: ResourceDef = {
  key: "products", model: "product", label: "Товар", titleField: "name", schema: productSchema,
  view: ["assortment.view", "sales.view", "orders.view"], edit: "assortment.edit",
  include: { category: { select: { id: true, name: true } }, supplier: { select: { id: true, name: true } } }, orderBy: { name: "asc" },
  prepare: async (_ctx, data, before) => {
    // Доступность по точкам: только существующие точки.
    const ids = (data.outletIds as string[]) ?? [];
    if (ids.length) data.outletIds = (await db.outlet.findMany({ where: { id: { in: ids } }, select: { id: true } })).map((o) => o.id);
    if (data.posSort == null) data.posSort = before ? (before.posSort as number) ?? 0 : await nextPosSort((data.categoryId as string | null) ?? null);
    // Артикул присваивается при создании и не меняется при переименовании или смене категории.
    return prepareProductSku(data, before);
  },
  beforeDelete: async (_c, row) => {
    const id = row.id as string;
    const [s, o, r] = await Promise.all([db.saleLine.count({ where: { productId: id } }), db.orderLine.count({ where: { productId: id } }), db.recipe.count({ where: { productId: id } })]);
    if (s || o || r) throw conflict("Товар используется в продажах, заказах или техкартах — снимите признак «активен»");
  },
};

const POS_SORT_STEP = 10;
const POS_SORT_MAX = 9999;

/** «Порядок на кассе» по умолчанию: после последнего товара той же категории (касса сортирует внутри группы). */
async function nextPosSort(categoryId: string | null) {
  const last = await db.product.aggregate({ where: { categoryId }, _max: { posSort: true } });
  const max = last._max.posSort;
  return max == null ? 0 : Math.min(POS_SORT_MAX, max + POS_SORT_STEP);
}

/** Ассортимент с расчётной себестоимостью по активной техкарте и маржинальностью. */
export async function listProducts(ctx: AuthCtx) {
  assertPerm(ctx, "assortment.view");
  const [products, recipes] = await Promise.all([
    db.product.findMany({ include: { category: { select: { id: true, name: true, skuPrefix: true } }, supplier: { select: { id: true, name: true } }, stockItem: { select: { id: true } } }, orderBy: { name: "asc" } }),
    db.recipe.findMany({ where: { status: "ACTIVE", productId: { not: null } }, include: recipeInclude }),
  ]);
  const byProduct = new Map(recipes.map((r) => [r.productId!, r]));
  const showRecipeCost = can(ctx, "recipes.view") || can(ctx, "assortment.edit");
  return products.map((p) => {
    const r = byProduct.get(p.id);
    const recipeCost = r && showRecipeCost ? costOf(r).unitCostKop : null;
    const cost = recipeCost ?? (p.manualCostKop === null ? null : Number(p.manualCostKop));
    const price = p.priceKop === null ? null : Number(p.priceKop);
    return {
      ...serialize(p),
      recipeId: r?.id ?? null,
      costKop: cost,
      costSource: recipeCost !== null ? "recipe" : cost !== null ? "manual" : null,
      marginBp: price !== null && cost !== null ? marginBp(price, cost) : null,
      markupBp: price !== null && cost !== null ? markupBp(price, cost) : null,
    };
  });
}

/** Создать складскую позицию «готовая продукция» для товара (для учёта выпуска и остатков). */
export async function linkProductStock(ctx: AuthCtx, productId: string) {
  assertPerm(ctx, "assortment.edit");
  const p = await db.product.findUnique({ where: { id: productId }, include: { stockItem: true } });
  if (!p) throw conflict("Товар не найден");
  if (p.stockItem) return serialize(p.stockItem);
  const item = await db.stockItem.create({
    data: { name: p.name, sku: p.sku, kind: "FINISHED", unit: p.isWeighted ? "кг" : "шт", productId: p.id, shelfLifeDays: p.shelfLifeHours ? Math.ceil(p.shelfLifeHours / 24) : null, storage: p.storage },
  });
  return serialize(item);
}

/** Публичный каталог для интернет-магазина (по ключу SITE_API_KEY). Только опубликованные активные товары. */
export async function publicCatalog() {
  const [rows, outlets] = await Promise.all([
    db.product.findMany({ where: { isActive: true, showOnSite: true }, include: { category: true }, orderBy: { name: "asc" } }),
    db.outlet.findMany({ select: { id: true, name: true, city: true, address: true, status: true } }),
  ]);
  return {
    generatedAt: new Date().toISOString(),
    currency: "RUB",
    outlets,
    products: rows.map((p) => ({
      id: p.id, sku: p.sku, pluCode: p.pluCode, barcode: p.barcode, name: p.name, category: p.category?.name ?? null, description: p.description,
      composition: p.composition, allergens: p.allergens, nutrition: p.nutrition, unit: p.unit, weightGrams: p.weightGrams, isWeighted: p.isWeighted,
      priceKop: p.priceKop === null ? null : Number(p.priceKop), shelfLifeHours: p.shelfLifeHours, storage: p.storage, outletIds: p.outletIds,
    })),
  };
}

/** Карточка товара: расчётные показатели, техкарты, складская позиция. */
export async function getProductCard(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "assortment.view");
  const row = (await listProducts(ctx)).find((p) => p.id === id);
  if (!row) return null;
  const recipes = can(ctx, "recipes.view")
    ? await db.recipe.findMany({ where: { productId: id }, select: { id: true, name: true, version: true, status: true }, orderBy: { version: "desc" } })
    : [];
  const stockItem = await db.stockItem.findUnique({ where: { productId: id }, select: { id: true, name: true, unit: true } });
  const modifierGroups = (await db.productModifierGroup.findMany({ where: { productId: id }, include: { group: { select: { id: true, name: true, required: true, isActive: true, options: { where: { isActive: true }, select: { name: true } } } } } })).map((l) => ({ id: l.group.id, name: l.group.name, required: l.group.required, isActive: l.group.isActive, options: l.group.options.map((o) => o.name) }));
  return { product: row, recipes, stockItem, modifierGroups };
}
