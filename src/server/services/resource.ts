import { assignedOutlet } from "../auth/outlet-scope";
import type { z } from "zod";
import { db } from "../db";
import { audit } from "../audit";
import { assertAnyPerm, assertEntity, assertPerm, type AuthCtx } from "../auth/context";
import type { Permission } from "../auth/permissions";
import { badRequest, conflict, forbidden, notFound } from "../errors";
import { asInput, diff, serialize, toDb } from "./common";
import { resolveLegalEntityId } from "./legal-entity";

/**
 * Универсальный CRUD-ресурс: проверка прав на сервере, изоляция юрлиц, журнал действий,
 * валидация Zod (PATCH — слияние с текущей записью и проверка полной схемой).
 */
export interface ResourceDef<S extends z.ZodObject = z.ZodObject> {
  /** Сегмент URL и тип сущности в журнале. */
  key: string;
  /** Имя делегата Prisma (db[model]). */
  model: string;
  label: string;
  /** Поле для краткого описания в журнале. */
  titleField: string;
  schema: S;
  view: Permission[];
  edit: Permission;
  /** Запись принадлежит юрлицу (поле legalEntityId) — изоляция данных. */
  entityScoped?: boolean;
  /** Юрлицо необязательно (null — общие для сети записи). */
  entityOptional?: boolean;
  include?: Record<string, unknown>;
  orderBy?: unknown;
  /** Дополнительный фильтр списка (например, курьер видит только свои). */
  where?: (ctx: AuthCtx) => Record<string, unknown> | undefined | Promise<Record<string, unknown> | undefined>;
  /** Подготовка данных перед записью (проверки, вычисляемые поля). */
  prepare?: (ctx: AuthCtx, data: Record<string, unknown>, before: Record<string, unknown> | null) => Promise<Record<string, unknown>> | Record<string, unknown>;
  /** Удаление запрещено, если есть связанные данные. */
  beforeDelete?: (ctx: AuthCtx, row: Record<string, unknown>) => Promise<void>;
  /** Постобработка DTO (например, скрыть ставки без права staff.pay). */
  present?: (ctx: AuthCtx, row: Record<string, unknown>) => Record<string, unknown>;
  /** Поле createdById заполняется автоматически. */
  trackCreator?: boolean;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- делегаты Prisma различаются по типам; ресурсы описаны декларативно
const delegate = (def: ResourceDef): any => (db as unknown as Record<string, unknown>)[def.model];

const POINT_RESOURCES = new Set(["employee", "financeBudget", "shift", "warehouse", "workTask"]);

async function pointFilter(ctx: AuthCtx, def: ResourceDef) {
  if (!POINT_RESOURCES.has(def.model)) return {};
  const outlet = await assignedOutlet(ctx);
  return outlet ? { outletId: outlet.id } : {};
}

async function ensurePoint(ctx: AuthCtx, def: ResourceDef, data: Record<string, unknown>) {
  const filter = await pointFilter(ctx, def);
  if (!filter.outletId) return;
  if (data.outletId && data.outletId !== filter.outletId) throw forbidden("Доступна только назначенная точка");
  data.outletId = filter.outletId;
}
function scopeWhere(ctx: AuthCtx, def: ResourceDef) {
  if (!def.entityScoped) return {};
  if (def.entityOptional) return { OR: [{ legalEntityId: null }, { legalEntityId: { in: ctx.legalEntityIds } }] };
  return { legalEntityId: { in: ctx.legalEntityIds } };
}

function present(ctx: AuthCtx, def: ResourceDef, row: unknown) {
  const s = serialize(row) as Record<string, unknown>;
  return def.present ? def.present(ctx, s) : s;
}

export async function listResource(ctx: AuthCtx, def: ResourceDef) {
  assertAnyPerm(ctx, ...def.view);
  const rows = await delegate(def).findMany({
    where: { ...scopeWhere(ctx, def), ...((await def.where?.(ctx)) ?? {}), ...await pointFilter(ctx, def) },
    include: def.include,
    orderBy: def.orderBy ?? { createdAt: "desc" },
  });
  return (rows as unknown[]).map((r) => present(ctx, def, r));
}

async function load(ctx: AuthCtx, def: ResourceDef, id: string) {
  const row = await delegate(def).findFirst({ where: { id, ...scopeWhere(ctx, def), ...((await def.where?.(ctx)) ?? {}), ...await pointFilter(ctx, def) }, include: def.include });
  if (!row) throw notFound(`${def.label}: запись не найдена`);
  return row as Record<string, unknown>;
}

export async function getResource(ctx: AuthCtx, def: ResourceDef, id: string) {
  assertAnyPerm(ctx, ...def.view);
  return present(ctx, def, await load(ctx, def, id));
}

function checkEntity(ctx: AuthCtx, def: ResourceDef, data: Record<string, unknown>) {
  if (!def.entityScoped) return;
  const le = data.legalEntityId as string | null | undefined;
  if (!le) {
    if (def.entityOptional) return;
    throw badRequest("Укажите юрлицо", { fieldErrors: { legalEntityId: ["Обязательное поле"] } });
  }
  assertEntity(ctx, le);
}

function strip(data: Record<string, unknown>) {
  // Включённые связи не пишем обратно.
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) if (v === null || typeof v !== "object" || Array.isArray(v) || v instanceof Date) out[k] = v;
  return out;
}

function uniqueError(e: unknown): never {
  if (e && typeof e === "object" && (e as { code?: string }).code === "P2002") throw conflict("Запись с такими значениями уже существует");
  throw e;
}

export async function createResource(ctx: AuthCtx, def: ResourceDef, input: Record<string, unknown>) {
  assertPerm(ctx, def.edit);
  const resolved = def.entityScoped && !def.entityOptional
    ? { ...input, legalEntityId: await resolveLegalEntityId(ctx, input) }
    : input;
  const parsed = def.schema.parse(resolved) as Record<string, unknown>;
  checkEntity(ctx, def, parsed);
  let data = toDb(parsed);
  await ensurePoint(ctx, def, data);
  if (def.prepare) data = await def.prepare(ctx, data, null);
  if (def.trackCreator) data.createdById = ctx.user.id;
  const row = await delegate(def).create({ data, include: def.include }).catch(uniqueError);
  await audit(ctx, `${def.key}.created`, def.key, row.id, { summary: String(row[def.titleField] ?? ""), after: strip(row) });
  return present(ctx, def, row);
}

export async function updateResource(ctx: AuthCtx, def: ResourceDef, id: string, body: Record<string, unknown>) {
  assertPerm(ctx, def.edit);
  const before = await load(ctx, def, id);
  const keys = Object.keys(def.schema.shape);
  const merged = { ...asInput(before, keys), ...body } as Record<string, unknown>;
  const resolved = def.entityScoped && !def.entityOptional
    ? { ...merged, legalEntityId: await resolveLegalEntityId(ctx, body, before) }
    : merged;
  const parsed = def.schema.parse(resolved) as Record<string, unknown>;
  checkEntity(ctx, def, parsed);
  let data = toDb(parsed);
  await ensurePoint(ctx, def, data);
  if (def.prepare) data = await def.prepare(ctx, data, before);
  const row = await delegate(def).update({ where: { id, ...await pointFilter(ctx, def) }, data, include: def.include }).catch(uniqueError);
  const d = diff(strip(before), strip(row));
  if (Object.keys(d.after).length) await audit(ctx, `${def.key}.updated`, def.key, id, { summary: String(row[def.titleField] ?? ""), ...d });
  return present(ctx, def, row);
}

export async function deleteResource(ctx: AuthCtx, def: ResourceDef, id: string) {
  assertPerm(ctx, def.edit);
  const before = await load(ctx, def, id);
  if (def.beforeDelete) await def.beforeDelete(ctx, before);
  try {
    await delegate(def).delete({ where: { id, ...await pointFilter(ctx, def) } });
  } catch (e) {
    if (e && typeof e === "object" && (e as { code?: string }).code === "P2003") throw conflict("Запись используется в других данных — удалите или измените их сначала, либо архивируйте запись");
    throw e;
  }
  await audit(ctx, `${def.key}.deleted`, def.key, id, { summary: String(before[def.titleField] ?? ""), before: strip(before) });
  return { ok: true };
}
