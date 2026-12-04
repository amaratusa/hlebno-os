import { db } from "../db";
import { forbidden } from "../errors";
import { assertEntity, type AuthCtx } from "./context";

/** Управляющий закрепляется за точкой через карточку сотрудника, а не через параметры запроса. */
export async function assignedOutlet(ctx: AuthCtx): Promise<{ id: string; legalEntityId: string } | null> {
  if (ctx.user.role !== "OUTLET_MANAGER") return null;
  const employee = await db.employee.findUnique({
    where: { userId: ctx.user.id },
    select: { status: true, legalEntityId: true, outlet: { select: { id: true, legalEntityId: true } } },
  });
  const point = employee?.outlet;
  if (!point || employee.status !== "ACTIVE" || employee.legalEntityId !== point.legalEntityId) {
    throw forbidden("Управляющему не назначена действующая точка");
  }
  assertEntity(ctx, point.legalEntityId);
  return point;
}

export async function assertOutlet(ctx: AuthCtx, outletId: string | null, legalEntityId?: string) {
  if (legalEntityId) assertEntity(ctx, legalEntityId);
  const fixed = ctx.posSessionOutletId ?? ctx.terminal?.outletId;
  if (fixed && fixed !== outletId) throw forbidden("Доступна только назначенная точка");
  const own = await assignedOutlet(ctx);
  if (own && (own.id !== outletId || (legalEntityId && own.legalEntityId !== legalEntityId))) {
    throw forbidden("Доступна только назначенная точка");
  }
}
