import { randomUUID } from "node:crypto";
import { db } from "../../db";
import { audit } from "../../audit";
import { assertAnyPerm, assertPerm, can, type AuthCtx } from "../../auth/context";
import { conflict, notFound } from "../../errors";
import { serialize } from "../common";
import { costRecipe, type IngredientInput } from "@/lib/calc/recipe";
import { recipeSchema } from "@/lib/schemas-ops";
import type { z } from "zod";

export const recipeInclude = {
  product: { select: { id: true, name: true, priceKop: true, writeOffMode: true } },
  ingredients: { include: { item: { select: { id: true, name: true, unit: true, costKop: true } } }, orderBy: { sortOrder: "asc" as const } },
};

type RecipeRow = NonNullable<Awaited<ReturnType<typeof loadRaw>>>;
const loadRaw = (id: string) => db.recipe.findUnique({ where: { id }, include: recipeInclude });

export function ingredientsOf(r: RecipeRow): IngredientInput[] {
  return r.ingredients.map((i) => ({
    itemId: i.itemId, name: i.item.name, unit: i.item.unit, qtyMilli: i.qtyMilli, role: i.role,
    unitCostKop: i.item.costKop === null ? null : Number(i.item.costKop),
  }));
}

export function costOf(r: RecipeRow) {
  return costRecipe({
    yieldQty: r.yieldQty, lossBp: r.lossBp, packagingCostKop: r.packagingCostKop === null ? null : Number(r.packagingCostKop),
    directCostKop: r.directCostKop === null ? null : Number(r.directCostKop), targetMarginBp: r.targetMarginBp, ingredients: ingredientsOf(r),
  });
}

function dto(r: RecipeRow) {
  return { ...serialize(r), cost: costOf(r) };
}

export async function listRecipes(ctx: AuthCtx) {
  assertPerm(ctx, "recipes.view");
  const rows = await db.recipe.findMany({ include: recipeInclude, orderBy: [{ name: "asc" }, { version: "desc" }] });
  return rows.map((r) => {
    const c = costOf(r);
    return { ...serialize({ ...r, ingredients: undefined }), ingredientCount: r.ingredients.length, unitCostKop: c.unitCostKop, batchCostKop: c.batchCostKop, hydrationBp: c.hydrationBp, missingPrices: c.missingPrices.length, recommendedPriceKop: c.recommendedPriceKop };
  });
}

/** Для производства без доступа к рецептурам: только название и выход. */
export async function listRecipeOptions(ctx: AuthCtx) {
  assertAnyPerm(ctx, "recipes.view", "production.view");
  return db.recipe.findMany({ where: { status: { not: "ARCHIVED" } }, select: { id: true, name: true, version: true, status: true, yieldQty: true }, orderBy: { name: "asc" } });
}

export async function getRecipe(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "recipes.view");
  const r = await loadRaw(id);
  if (!r) throw notFound("Техкарта не найдена");
  const [versions, attachments, batches] = await Promise.all([
    db.recipe.findMany({ where: { familyId: r.familyId }, select: { id: true, version: true, status: true, updatedAt: true }, orderBy: { version: "desc" } }),
    db.attachment.findMany({ where: { entityType: "recipe", entityId: id }, orderBy: { createdAt: "desc" } }),
    db.productionTask.findMany({ where: { recipeId: id, status: "DONE" }, orderBy: { date: "desc" }, take: 50, select: { id: true, date: true, actualQty: true, defectQty: true, batchCode: true, batchCostKop: true, unitCostKop: true } }),
  ]);
  return { recipe: dto(r), versions: serialize(versions), attachments: serialize(attachments), batches: serialize(batches), canEdit: can(ctx, "recipes.edit") };
}

function ingredientData(input: z.infer<typeof recipeSchema>) {
  return input.ingredients.map((i, idx) => ({ itemId: i.itemId, qtyMilli: i.qtyMilli, role: i.role, comment: i.comment, sortOrder: idx }));
}

function scalar(input: z.infer<typeof recipeSchema>) {
  const { ingredients: _i, ...rest } = input;
  void _i;
  return {
    ...rest,
    packagingCostKop: rest.packagingCostKop === null ? null : BigInt(rest.packagingCostKop),
    directCostKop: rest.directCostKop === null ? null : BigInt(rest.directCostKop),
  };
}

export function draftRecipeData(ctx: AuthCtx, input: z.infer<typeof recipeSchema>, familyId: string) {
  return { ...scalar(input), status: "DRAFT" as const, familyId, version: 1, createdById: ctx.user.id, ingredients: { create: ingredientData(input) } };
}

export async function createRecipe(ctx: AuthCtx, input: z.infer<typeof recipeSchema>) {
  assertPerm(ctx, "recipes.edit");
  const r = await db.recipe.create({
    data: { ...scalar(input), familyId: randomUUID(), version: 1, createdById: ctx.user.id, ingredients: { create: ingredientData(input) } },
    include: recipeInclude,
  });
  if (r.status === "ACTIVE") await archiveSiblings(r.familyId, r.id);
  await audit(ctx, "recipe.created", "recipe", r.id, { summary: `${r.name} v${r.version}`, after: dto(r) });
  return dto(r);
}

async function archiveSiblings(familyId: string, keepId: string) {
  await db.recipe.updateMany({ where: { familyId, id: { not: keepId }, status: "ACTIVE" }, data: { status: "ARCHIVED" } });
}

export async function updateRecipe(ctx: AuthCtx, id: string, input: z.infer<typeof recipeSchema>) {
  assertPerm(ctx, "recipes.edit");
  const before = await loadRaw(id);
  if (!before) throw notFound("Техкарта не найдена");
  const r = await db.$transaction(async (tx) => {
    await tx.recipeIngredient.deleteMany({ where: { recipeId: id } });
    return tx.recipe.update({ where: { id }, data: { ...scalar(input), ingredients: { create: ingredientData(input) } }, include: recipeInclude });
  });
  if (r.status === "ACTIVE") await archiveSiblings(r.familyId, r.id);
  await audit(ctx, "recipe.updated", "recipe", id, { summary: `${r.name} v${r.version}`, before: dto(before), after: dto(r) });
  return dto(r);
}

/** Новая версия: копия текущей, статус «черновик». История версий сохраняется. */
export async function newRecipeVersion(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "recipes.edit");
  const src = await loadRaw(id);
  if (!src) throw notFound("Техкарта не найдена");
  const max = await db.recipe.aggregate({ where: { familyId: src.familyId }, _max: { version: true } });
  const { id: _id, createdAt: _c, updatedAt: _u, ingredients, product: _p, ...rest } = src;
  void _id; void _c; void _u; void _p;
  const r = await db.recipe.create({
    data: {
      ...rest, version: (max._max.version ?? 1) + 1, status: "DRAFT", createdById: ctx.user.id,
      ingredients: { create: ingredients.map((i) => ({ itemId: i.itemId, qtyMilli: i.qtyMilli, role: i.role, comment: i.comment, sortOrder: i.sortOrder })) },
    },
    include: recipeInclude,
  });
  await audit(ctx, "recipe.version", "recipe", r.id, { summary: `${r.name}: версия ${r.version} из v${src.version}` });
  return dto(r);
}

export async function deleteRecipe(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "recipes.edit");
  const r = await loadRaw(id);
  if (!r) throw notFound("Техкарта не найдена");
  if (await db.productionTask.count({ where: { recipeId: id } })) throw conflict("По техкарте есть производственные задания — переведите её в архив");
  await db.recipe.delete({ where: { id } });
  await audit(ctx, "recipe.deleted", "recipe", id, { summary: `${r.name} v${r.version}`, before: dto(r) });
  return { ok: true };
}

export { loadRaw as loadRecipe };
