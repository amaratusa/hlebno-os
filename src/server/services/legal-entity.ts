import { db } from "../db";
import type { AuthCtx } from "../auth/context";
import { badRequest } from "../errors";

function idOf(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

async function entityOfOutlet(outletId: string): Promise<string> {
  const o = await db.outlet.findFirst({ where: { id: outletId }, select: { legalEntityId: true } });
  if (!o) throw badRequest("Точка не найдена", { fieldErrors: { outletId: ["Не найдена"] } });
  return o.legalEntityId;
}

async function firstLegalEntityId(ctx: AuthCtx): Promise<string | undefined> {
  if (ctx.legalEntityIds.length === 0) return undefined;
  if (ctx.legalEntityIds.length === 1) return ctx.legalEntityIds[0];
  const row = await db.legalEntity.findFirst({
    where: { id: { in: ctx.legalEntityIds } },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  return row?.id ?? ctx.legalEntityIds[0];
}

/**
 * Если юрлицо не передано: берём из выбранной точки, иначе единственное/первое доступное юрлицо.
 * Если переданы и юрлицо, и точка — точка должна принадлежать этому юрлицу.
 */
export async function resolveLegalEntityId(
  ctx: AuthCtx,
  input: { legalEntityId?: unknown; outletId?: unknown },
  existing?: { legalEntityId?: unknown; outletId?: unknown } | null,
): Promise<string | undefined> {
  const explicit = idOf(input.legalEntityId);
  const requestOutlet = input.outletId === null || input.outletId === "" ? null : idOf(input.outletId);
  const outletId = requestOutlet === null ? undefined : requestOutlet ?? idOf(existing?.outletId);
  const existingEntity = idOf(existing?.legalEntityId);

  if (explicit && outletId) {
    const fromOutlet = await entityOfOutlet(outletId);
    if (fromOutlet !== explicit) throw badRequest("Точка не принадлежит выбранному юрлицу", { fieldErrors: { outletId: ["Другое юрлицо"] } });
    return explicit;
  }
  if (explicit) return explicit;
  if (requestOutlet) return entityOfOutlet(requestOutlet);
  if (existingEntity) return existingEntity;
  if (outletId) return entityOfOutlet(outletId);
  return firstLegalEntityId(ctx);
}
