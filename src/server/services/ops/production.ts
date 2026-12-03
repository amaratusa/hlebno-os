import { assignedOutlet, assertOutlet } from "../../auth/outlet-scope";
import { db } from "../../db";
import { audit } from "../../audit";
import { assertEntity, assertPerm, can, type AuthCtx } from "../../auth/context";
import { badRequest, conflict, notFound } from "../../errors";
import { serialize } from "../common";
import { computeBalances } from "./stock";
import { costOf, ingredientsOf, loadRecipe } from "./recipes";
import { scaleIngredients } from "@/lib/calc/recipe";
import { parseDateOnly } from "@/lib/dates";
import { productionCompleteSchema, productionTaskSchema } from "@/lib/schemas-ops";
import type { z } from "zod";

const include = {
  recipe: { select: { id: true, name: true, version: true, yieldQty: true, productId: true } },
  warehouse: { select: { id: true, name: true, outletId: true } },
  assignee: { select: { id: true, name: true } },
};

/** Себестоимость партий видна только при доступе к рецептурам или финансам (ТЗ §16). */
function present(ctx: AuthCtx, row: unknown) {
  const s = serialize(row) as Record<string, unknown>;
  if (!can(ctx, "recipes.view") && !can(ctx, "finance.view")) {
    s.batchCostKop = null;
    s.unitCostKop = null;
  }
  return s;
}

export async function listProduction(ctx: AuthCtx, q: { from?: string; to?: string }) {
  assertPerm(ctx, "production.view");
  const point = await assignedOutlet(ctx);
  const where: Record<string, unknown> = { warehouse: point ? { outletId: point.id } : undefined, legalEntityId: { in: ctx.legalEntityIds } };
  if (q.from || q.to) where.date = { ...(q.from ? { gte: parseDateOnly(q.from) } : {}), ...(q.to ? { lte: parseDateOnly(q.to) } : {}) };
  const rows = await db.productionTask.findMany({ where, include, orderBy: [{ date: "asc" }, { createdAt: "asc" }] });
  return rows.map((r) => present(ctx, r));
}

async function load(ctx: AuthCtx, id: string) {
  const t = await db.productionTask.findUnique({ where: { id }, include });
  if (!t) throw notFound("Задание не найдено");
  await assertOutlet(ctx, t.warehouse.outletId, t.legalEntityId);
  return t;
}

async function checkRefs(ctx: AuthCtx, input: z.infer<typeof productionTaskSchema>) {
  assertEntity(ctx, input.legalEntityId);
  const w = await db.warehouse.findUnique({ where: { id: input.warehouseId } });
  if (!w || w.legalEntityId !== input.legalEntityId) throw badRequest("Склад другого юрлица", { fieldErrors: { warehouseId: ["Другое юрлицо"] } });
  await assertOutlet(ctx, w.outletId, w.legalEntityId);
  const r = await db.recipe.findUnique({ where: { id: input.recipeId } });
  if (!r) throw notFound("Техкарта не найдена");
  if (r.status === "ARCHIVED") throw badRequest("Техкарта в архиве — выберите актуальную версию", { fieldErrors: { recipeId: ["В архиве"] } });
}

export async function createProductionTask(ctx: AuthCtx, input: z.infer<typeof productionTaskSchema>) {
  assertPerm(ctx, "production.edit");
  await checkRefs(ctx, input);
  const t = await db.productionTask.create({ data: { ...input, date: parseDateOnly(input.date) }, include });
  await audit(ctx, "production.created", "productionTask", t.id, { summary: `${t.recipe.name} × ${t.plannedQty} на ${input.date}`, after: t });
  return present(ctx, t);
}

export async function updateProductionTask(ctx: AuthCtx, id: string, input: z.infer<typeof productionTaskSchema>) {
  assertPerm(ctx, "production.edit");
  const before = await load(ctx, id);
  if (before.status !== "PLANNED") throw conflict("Изменять можно только запланированное задание");
  await checkRefs(ctx, input);
  const t = await db.productionTask.update({ where: { id }, data: { ...input, date: parseDateOnly(input.date) }, include });
  await audit(ctx, "production.updated", "productionTask", id, { summary: t.recipe.name, before, after: t });
  return present(ctx, t);
}

export async function deleteProductionTask(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "production.edit");
  const t = await load(ctx, id);
  if (t.status === "DONE" || t.status === "IN_PROGRESS") throw conflict("Задание в работе или выполнено — его можно только отменить");
  await db.productionTask.delete({ where: { id } });
  await audit(ctx, "production.deleted", "productionTask", id, { summary: t.recipe.name, before: t });
  return { ok: true };
}

export async function setProductionStatus(ctx: AuthCtx, id: string, status: "IN_PROGRESS" | "CANCELLED" | "PLANNED") {
  assertPerm(ctx, "production.edit");
  const t = await load(ctx, id);
  const allowed: Record<string, string[]> = { IN_PROGRESS: ["PLANNED"], CANCELLED: ["PLANNED", "IN_PROGRESS"], PLANNED: ["CANCELLED", "IN_PROGRESS"] };
  if (!allowed[status].includes(t.status)) throw conflict("Недопустимая смена статуса");
  const u = await db.productionTask.updateMany({ where: { id, status: t.status }, data: { status } });
  if (!u.count) throw conflict("Задание уже изменили");
  await audit(ctx, "production.status", "productionTask", id, { summary: `${t.recipe.name}: ${t.status} → ${status}` });
  return present(ctx, await load(ctx, id));
}

/**
 * Выпуск: фиксирует факт и брак, сохраняет себестоимость партии по текущим ценам,
 * списывает сырьё со склада и приходует готовую продукцию (если товар связан с номенклатурой).
 */
export async function completeProductionTask(ctx: AuthCtx, id: string, input: z.infer<typeof productionCompleteSchema>) {
  assertPerm(ctx, "production.edit");
  const t = await load(ctx, id);
  if (t.status !== "PLANNED" && t.status !== "IN_PROGRESS") throw conflict("Задание уже закрыто");
  const recipe = await loadRecipe(t.recipeId);
  if (!recipe) throw notFound("Техкарта не найдена");
  const produced = input.actualQty + input.defectQty;
  if (produced <= 0) throw badRequest("Укажите выпуск или брак", { fieldErrors: { actualQty: ["Больше нуля"] } });
  const cost = costOf(recipe);
  const scale = produced / Math.max(1, recipe.yieldQty);
  const batchCost = Math.round(cost.batchCostKop * scale);
  const unitCost = input.actualQty > 0 ? Math.round(batchCost / input.actualQty) : null;
  const need = scaleIngredients({ yieldQty: recipe.yieldQty, ingredients: ingredientsOf(recipe) }, produced);
  if (input.writeOffRaw) {
    const bal = await computeBalances([t.legalEntityId], t.warehouseId);
    const have = new Map(bal.filter((b) => b.warehouseId === t.warehouseId).map((b) => [b.itemId, b.qtyMilli]));
    const short = need.filter((n) => (have.get(n.itemId) ?? 0) < n.qtyMilli);
    if (short.length) {
      throw badRequest(
        `Не хватает сырья на складе «${t.warehouse.name}»: ${short.map((s) => `${s.name} (нужно ${s.qtyMilli / 1000} ${s.unit}, есть ${(have.get(s.itemId) ?? 0) / 1000})`).join("; ")}. Оприходуйте сырьё или закройте выпуск без списания.`,
      );
    }
  }
  const finished = recipe.productId ? await db.stockItem.findUnique({ where: { productId: recipe.productId } }) : null;
  const date = t.date;
  await db.$transaction(async (tx) => {
    const u = await tx.productionTask.updateMany({
      where: { id, status: { in: ["PLANNED", "IN_PROGRESS"] } },
      data: { status: "DONE", actualQty: input.actualQty, defectQty: input.defectQty, batchCode: input.batchCode, batchCostKop: BigInt(batchCost), unitCostKop: unitCost === null ? null : BigInt(unitCost), completedAt: new Date() },
    });
    if (!u.count) throw conflict("Задание уже закрыто");
    if (input.writeOffRaw) {
      for (const n of need) {
        if (n.qtyMilli <= 0) continue;
        await tx.stockMovement.create({ data: { legalEntityId: t.legalEntityId, warehouseId: t.warehouseId, itemId: n.itemId, type: "PRODUCTION_OUT", qtyMilli: n.qtyMilli, date, productionTaskId: id, reason: `Выпуск: ${recipe.name}`, createdById: ctx.user.id } });
      }
    }
    if (finished && input.actualQty > 0) {
      await tx.stockMovement.create({
        data: {
          legalEntityId: t.legalEntityId, warehouseId: t.warehouseId, itemId: finished.id, type: "PRODUCTION_IN", qtyMilli: input.actualQty * 1000,
          unitCostKop: unitCost === null ? null : BigInt(unitCost), date, batchCode: input.batchCode, productionTaskId: id, reason: `Выпуск: ${recipe.name}`, createdById: ctx.user.id,
          expiryDate: recipe.product && finished.shelfLifeDays ? new Date(date.getTime() + finished.shelfLifeDays * 86400_000) : null,
        },
      });
      if (unitCost !== null) await tx.stockItem.update({ where: { id: finished.id }, data: { costKop: BigInt(unitCost) } });
    }
  });
  await audit(ctx, "production.done", "productionTask", id, { summary: `${recipe.name}: выпуск ${input.actualQty}, брак ${input.defectQty}` });
  return present(ctx, await load(ctx, id));
}

/** Потребность в сырье на период по запланированным заданиям против остатков. */
export async function productionNeeds(ctx: AuthCtx, q: { from: string; to: string }) {
  assertPerm(ctx, "production.view");
  const point = await assignedOutlet(ctx);
  const tasks = await db.productionTask.findMany({
    where: { warehouse: point ? { outletId: point.id } : undefined, legalEntityId: { in: ctx.legalEntityIds }, status: { in: ["PLANNED", "IN_PROGRESS"] }, date: { gte: parseDateOnly(q.from), lte: parseDateOnly(q.to) } },
    include: { warehouse: { select: { id: true, name: true } }, recipe: { include: { ingredients: { include: { item: true } } } } },
  });
  const need = new Map<string, { itemId: string; name: string; unit: string; qtyMilli: number; warehouse: { id: string; name: string } }>();
  for (const t of tasks) {
    const scaled = scaleIngredients(
      { yieldQty: t.recipe.yieldQty, ingredients: t.recipe.ingredients.map((i) => ({ itemId: i.itemId, name: i.item.name, unit: i.item.unit, qtyMilli: i.qtyMilli, role: i.role, unitCostKop: null })) },
      t.plannedQty,
    );
    for (const s of scaled) {
      const key = `${t.warehouseId}:${s.itemId}`;
      const cur = need.get(key) ?? { ...s, warehouse: t.warehouse, qtyMilli: 0 };
      cur.qtyMilli += s.qtyMilli;
      need.set(key, cur);
    }
  }
  const bal = await computeBalances(ctx.legalEntityIds, undefined, point?.id);
  const have = new Map<string, number>();
  for (const b of bal) have.set(`${b.warehouseId}:${b.itemId}`, b.qtyMilli);
  return [...need.entries()].map(([key, n]) => {
    const onHandMilli = have.get(key) ?? 0;
    return { ...n, onHandMilli, shortageMilli: Math.max(0, n.qtyMilli - onHandMilli) };
  }).sort((a, b) => a.warehouse.name.localeCompare(b.warehouse.name, "ru") || a.name.localeCompare(b.name, "ru"));
}
