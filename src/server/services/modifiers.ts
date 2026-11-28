import { db } from "../db";
import { audit } from "../audit";
import { assertPerm, type AuthCtx } from "../auth/context";
import { badRequest, conflict, notFound } from "../errors";
import { serialize } from "./common";
import { addDays, todayMsk } from "@/lib/dates";
import { effectiveMin, type ModGroup, type ModOption } from "@/lib/pos/modifiers";
import type { ConsumptionModifier } from "@/lib/calc/consumption";
import type { modifierGroupSchema } from "@/lib/schemas-ops";
import { Prisma } from "@/generated/prisma/client";
import type { z } from "zod";

type Client = Prisma.TransactionClient | typeof db;

function toOption(o: { id: string; name: string; priceDeltaKop: bigint; isDefault: boolean; effect: Prisma.JsonValue | null }): ModOption {
  return { id: o.id, name: o.name, priceDeltaKop: Number(o.priceDeltaKop), isDefault: o.isDefault, effect: (o.effect as ConsumptionModifier | null) ?? null };
}

const groupInclude = { options: { where: { isActive: true }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] } } satisfies Prisma.ModifierGroupInclude;

/** Активные группы модификаторов товаров (для кассы и проверки чека): без неактивных групп и вариантов. */
export async function loadProductModifiers(client: Client, productIds: string[]): Promise<Map<string, ModGroup[]>> {
  const out = new Map<string, ModGroup[]>();
  if (!productIds.length) return out;
  const links = await client.productModifierGroup.findMany({
    where: { productId: { in: productIds }, group: { isActive: true } },
    include: { group: { include: groupInclude } },
  });
  links.sort((a, b) => a.sortOrder - b.sortOrder || a.group.sortOrder - b.group.sortOrder || a.group.name.localeCompare(b.group.name, "ru"));
  for (const l of links) {
    if (!l.group.options.length) continue;
    const g: ModGroup = { id: l.group.id, name: l.group.name, required: l.group.required, minSelect: l.group.minSelect, maxSelect: l.group.maxSelect, options: l.group.options.map(toOption) };
    (out.get(l.productId) ?? out.set(l.productId, []).get(l.productId)!).push(g);
  }
  return out;
}

/** Варианты по идентификаторам без проверки правил: для чека, уже пробитого на ККТ в офлайне. */
export async function loadOptionsById(client: Client, ids: string[]): Promise<(ModOption & { groupId: string; groupName: string })[]> {
  if (!ids.length) return [];
  const rows = await client.modifierOption.findMany({ where: { id: { in: ids } }, include: { group: { select: { id: true, name: true } } } });
  const order = new Map(ids.map((id, i) => [id, i]));
  return rows.sort((a, b) => order.get(a.id)! - order.get(b.id)!).map((o) => ({ ...toOption(o), groupId: o.group.id, groupName: o.group.name }));
}

// ───────────────────────── Настройка в каталоге ─────────────────────────

export async function listModifierGroups(ctx: AuthCtx) {
  assertPerm(ctx, "assortment.view");
  const rows = await db.modifierGroup.findMany({
    include: { options: { orderBy: [{ sortOrder: "asc" }, { name: "asc" }] }, products: { select: { productId: true } } },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });
  return serialize(rows.map(({ products, ...g }) => ({ ...g, productIds: products.map((p) => p.productId) })));
}

type GroupInput = z.infer<typeof modifierGroupSchema>;

async function validateGroup(input: GroupInput) {
  const min = input.required ? Math.max(1, input.minSelect) : input.minSelect;
  if (min > input.maxSelect) throw badRequest("Минимум выбора больше максимума");
  const active = input.options.filter((o) => o.isActive);
  if (input.required && !active.length) throw badRequest("В обязательной группе нужен хотя бы один активный вариант");
  if (active.length < min) throw badRequest(`Активных вариантов (${active.length}) меньше минимума выбора (${min})`);
  const defaults = active.filter((o) => o.isDefault).length;
  if (defaults > input.maxSelect) throw badRequest(`Вариантов по умолчанию (${defaults}) больше максимума выбора (${input.maxSelect})`);
  if (new Set(input.options.map((o) => o.name.trim().toLowerCase())).size !== input.options.length) throw badRequest("Названия вариантов в группе не должны повторяться");
  const itemIds = new Set<string>();
  for (const o of input.options) {
    const e = o.effect;
    if (!e) continue;
    for (const a of e.add ?? []) itemIds.add(a.itemId);
    for (const r of e.replace ?? []) { itemIds.add(r.fromItemId); itemIds.add(r.toItemId); }
    for (const id of e.remove ?? []) itemIds.add(id);
  }
  if (itemIds.size) {
    const found = await db.stockItem.count({ where: { id: { in: [...itemIds] } } });
    if (found !== itemIds.size) throw badRequest("В составе варианта указана несуществующая складская позиция");
  }
  if (input.productIds.length) {
    const found = await db.product.count({ where: { id: { in: input.productIds } } });
    if (found !== new Set(input.productIds).size) throw badRequest("Товар не найден");
  }
}

export async function saveModifierGroup(ctx: AuthCtx, id: string | null, input: GroupInput) {
  assertPerm(ctx, "assortment.edit");
  const before = id ? await db.modifierGroup.findUnique({ where: { id }, include: { options: true, products: true } }) : null;
  if (id && !before) throw notFound("Группа модификаторов не найдена");
  await validateGroup(input);
  const min = input.required ? Math.max(1, input.minSelect) : input.minSelect;
  const productIds = [...new Set(input.productIds)];
  const saved = await db.$transaction(async (tx) => {
    const data = { name: input.name, required: input.required, minSelect: min, maxSelect: input.maxSelect, sortOrder: input.sortOrder, isActive: input.isActive };
    const group = id ? await tx.modifierGroup.update({ where: { id }, data }) : await tx.modifierGroup.create({ data });
    const keep = new Set(input.options.map((o) => o.id).filter((v): v is string => !!v));
    if (id) {
      const stale = before!.options.filter((o) => !keep.has(o.id));
      for (const o of stale) {
        // Вариант, уже попавший в чеки, не удаляем (история продаж): отключаем.
        const used = await tx.posReceiptLineModifier.count({ where: { optionId: o.id } });
        if (used) await tx.modifierOption.update({ where: { id: o.id }, data: { isActive: false, isDefault: false } });
        else await tx.modifierOption.delete({ where: { id: o.id } });
      }
    }
    for (const o of input.options) {
      const d = { name: o.name, priceDeltaKop: BigInt(o.priceDeltaKop), isDefault: o.isDefault && o.isActive, isActive: o.isActive, sortOrder: o.sortOrder, effect: (o.effect ?? undefined) as Prisma.InputJsonValue | undefined };
      if (o.id && before?.options.some((x) => x.id === o.id)) await tx.modifierOption.update({ where: { id: o.id }, data: { ...d, effect: o.effect ? (o.effect as Prisma.InputJsonValue) : Prisma.JsonNull } });
      else await tx.modifierOption.create({ data: { ...d, groupId: group.id } });
    }
    await tx.productModifierGroup.deleteMany({ where: { groupId: group.id } });
    if (productIds.length) await tx.productModifierGroup.createMany({ data: productIds.map((productId) => ({ productId, groupId: group.id, sortOrder: input.sortOrder })) });
    return group;
  });
  await audit(ctx, id ? "modifier-group.update" : "modifier-group.create", "modifierGroup", saved.id, { summary: `Модификаторы: «${input.name}», вариантов ${input.options.length}, товаров ${productIds.length}`, before, after: input });
  return serialize(await db.modifierGroup.findUnique({ where: { id: saved.id }, include: { options: { orderBy: [{ sortOrder: "asc" }, { name: "asc" }] }, products: { select: { productId: true } } } }));
}

export async function deleteModifierGroup(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "assortment.edit");
  const g = await db.modifierGroup.findUnique({ where: { id }, include: { options: { select: { id: true } } } });
  if (!g) throw notFound("Группа модификаторов не найдена");
  const used = await db.posReceiptLineModifier.count({ where: { optionId: { in: g.options.map((o) => o.id) } } });
  if (used) throw conflict("Группа уже использована в чеках — отключите её, а не удаляйте: история продаж сохранится");
  await db.modifierGroup.delete({ where: { id } });
  await audit(ctx, "modifier-group.delete", "modifierGroup", id, { summary: `Удалена группа модификаторов «${g.name}»` });
  return { ok: true };
}

/** Опции, нужные кассе: группы с вариантами по товару (только активные). */
export function groupsForPos(map: Map<string, ModGroup[]>, productId: string) {
  return (map.get(productId) ?? []).map((g) => ({
    id: g.id, name: g.name, required: effectiveMin(g) > 0, min: effectiveMin(g), max: g.maxSelect,
    options: g.options.map((o) => ({ id: o.id, name: o.name, priceDeltaKop: o.priceDeltaKop, isDefault: o.isDefault })),
  }));
}

// ───────────────────────── Отчёт «продажи по модификаторам» ─────────────────────────

export interface ModifierSalesRow {
  optionId: string | null;
  groupName: string;
  name: string;
  /** Сколько раз выбран, с учётом количества в строке и за вычетом возвратов. */
  qty: number;
  /** Выручка от надбавок: цена варианта × количество, до скидок на чек. */
  revenueKop: number;
}

/** Продажи по модификаторам за период по чекам кассы (возвраты вычитаются, аннулированные чеки не считаются). */
export async function modifierSales(ctx: AuthCtx, q: { from?: string; to?: string; outletId?: string }) {
  assertPerm(ctx, "sales.view");
  const to = q.to ?? todayMsk();
  const from = q.from ?? addDays(to, -29);
  const gte = new Date(`${from}T00:00:00+03:00`);
  const lt = new Date(`${addDays(to, 1)}T00:00:00+03:00`);
  const rows = await db.posReceiptLineModifier.findMany({
    where: {
      line: { receipt: { legalEntityId: { in: ctx.legalEntityIds }, soldAt: { gte, lt }, status: { not: "CANCELLED" }, ...(q.outletId ? { outletId: q.outletId } : {}) } },
    },
    select: { optionId: true, groupName: true, name: true, priceDeltaKop: true, line: { select: { qtyMilli: true, isWeighted: true, receipt: { select: { type: true } } } } },
  });
  const m = new Map<string, ModifierSalesRow>();
  for (const r of rows) {
    const sign = r.line.receipt.type === "REFUND" ? -1 : 1;
    const qty = r.line.qtyMilli / 1000;
    const key = r.optionId ?? `${r.groupName}|${r.name}`;
    const cur = m.get(key) ?? { optionId: r.optionId, groupName: r.groupName, name: r.name, qty: 0, revenueKop: 0 };
    cur.qty += sign * qty;
    cur.revenueKop += Math.round(sign * Number(r.priceDeltaKop) * qty);
    m.set(key, cur);
  }
  const items = [...m.values()].filter((r) => r.qty !== 0 || r.revenueKop !== 0).sort((a, b) => a.groupName.localeCompare(b.groupName, "ru") || b.qty - a.qty || a.name.localeCompare(b.name, "ru"));
  return { period: { from, to }, items, totalQty: items.reduce((a, r) => a + r.qty, 0), revenueKop: items.reduce((a, r) => a + r.revenueKop, 0) };
}
