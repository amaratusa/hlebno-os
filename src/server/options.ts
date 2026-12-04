import "server-only";
import { db } from "./db";
import { assignedOutlet } from "./auth/outlet-scope";
import type { AuthCtx } from "./auth/context";
import { ROLE_LABELS } from "@/lib/labels";

/** Справочники для выпадающих списков на страницах (с учётом доступа к юрлицам). */
export type Opt = { value: string; label: string };

export async function legalEntityOptions(ctx: AuthCtx): Promise<Opt[]> {
  return (await db.legalEntity.findMany({ where: { id: { in: ctx.legalEntityIds } }, orderBy: { createdAt: "asc" } })).map((e) => ({ value: e.id, label: e.name }));
}
export async function outletOptions(ctx: AuthCtx): Promise<(Opt & { legalEntityId: string })[]> {
  const point = await assignedOutlet(ctx);
  return (await db.outlet.findMany({ where: { id: point?.id, legalEntityId: { in: ctx.legalEntityIds } }, orderBy: { name: "asc" } })).map((o) => ({ value: o.id, label: o.name, legalEntityId: o.legalEntityId }));
}
export async function warehouseOptions(ctx: AuthCtx): Promise<(Opt & { legalEntityId: string })[]> {
  const point = await assignedOutlet(ctx);
  return (await db.warehouse.findMany({ where: { outletId: point?.id, legalEntityId: { in: ctx.legalEntityIds }, isArchived: false }, orderBy: { name: "asc" } })).map((w) => ({ value: w.id, label: w.name, legalEntityId: w.legalEntityId }));
}
export async function supplierOptions(): Promise<Opt[]> {
  return (await db.supplier.findMany({ where: { status: { not: "ARCHIVED" } }, orderBy: { name: "asc" } })).map((s) => ({ value: s.id, label: s.name }));
}
export async function stockItemOptions(kinds?: ("RAW" | "PACKAGING" | "FINISHED" | "OTHER")[]): Promise<(Opt & { unit: string; costKop: number | null })[]> {
  return (await db.stockItem.findMany({ where: { isArchived: false, ...(kinds ? { kind: { in: kinds } } : {}) }, orderBy: { name: "asc" } })).map((i) => ({ value: i.id, label: `${i.name} (${i.unit})`, unit: i.unit, costKop: i.costKop === null ? null : Number(i.costKop) }));
}
export async function productOptions(): Promise<(Opt & { priceKop: number | null; unit: string; category: string | null })[]> {
  return (await db.product.findMany({ where: { isActive: true }, include: { category: true }, orderBy: { name: "asc" } })).map((p) => ({ value: p.id, label: p.name, priceKop: p.priceKop === null ? null : Number(p.priceKop), unit: p.unit, category: p.category?.name ?? null }));
}
export async function productCategoryOptions(): Promise<Opt[]> {
  return (await db.productCategory.findMany({ orderBy: [{ sortOrder: "asc" }, { name: "asc" }] })).map((c) => ({ value: c.id, label: c.name }));
}
export async function userOptions(roles?: string[]): Promise<Opt[]> {
  return (await db.user.findMany({ where: { isActive: true, ...(roles ? { role: { in: roles as never } } : {}) }, orderBy: { name: "asc" } })).map((u) => ({ value: u.id, label: `${u.name} · ${ROLE_LABELS[u.role]}` }));
}
export async function accountOptions(ctx: AuthCtx): Promise<Opt[]> {
  return (await db.account.findMany({ where: { legalEntityId: { in: ctx.legalEntityIds }, isArchived: false }, orderBy: { name: "asc" } })).map((a) => ({ value: a.id, label: a.name }));
}
export async function employeeOptions(ctx: AuthCtx): Promise<Opt[]> {
  return (await db.employee.findMany({ where: { legalEntityId: { in: ctx.legalEntityIds }, status: "ACTIVE" }, orderBy: { fullName: "asc" } })).map((e) => ({ value: e.id, label: `${e.fullName} · ${e.position}` }));
}
export async function financeCategoryOptions(): Promise<(Opt & { kind: string })[]> {
  return (await db.financeCategory.findMany({ where: { isArchived: false, kind: { not: "TRANSFER" } }, orderBy: [{ kind: "asc" }, { name: "asc" }] })).map((c) => ({ value: c.id, label: `${c.kind === "INCOME" ? "Доход" : "Расход"}: ${c.name}`, kind: c.kind }));
}
export async function customerOptions(): Promise<Opt[]> {
  return (await db.customer.findMany({ orderBy: { name: "asc" }, take: 5000 })).map((c) => ({ value: c.id, label: c.phone ? `${c.name} · ${c.phone}` : c.name }));
}
export async function zoneOptions(): Promise<(Opt & { priceKop: number; minOrderKop: number | null; freeFromKop: number | null })[]> {
  return (await db.deliveryZone.findMany({ where: { isActive: true }, orderBy: { name: "asc" } })).map((z) => ({ value: z.id, label: z.name, priceKop: Number(z.priceKop), minOrderKop: z.minOrderKop === null ? null : Number(z.minOrderKop), freeFromKop: z.freeFromKop === null ? null : Number(z.freeFromKop) }));
}

/** Действующие техкарты по семьям — для привязки заготовок (полуфабрикатов) к их рецептуре. */
export async function recipeFamilyOptions(): Promise<Opt[]> {
  const rows = await db.recipe.findMany({ where: { status: "ACTIVE" }, select: { familyId: true, name: true }, orderBy: { name: "asc" } });
  return rows.map((r) => ({ value: r.familyId, label: r.name }));
}
