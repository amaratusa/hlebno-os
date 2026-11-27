import { db } from "../db";
import { audit } from "../audit";
import { assertPerm, type AuthCtx } from "../auth/context";
import { hashPassword, passwordProblems } from "../auth/password";
import { isPermission, ROLE_PERMISSIONS } from "../auth/permissions";
import type { RoleCode } from "@/lib/labels";
import { badRequest, conflict, forbidden, notFound } from "../errors";
import { serialize } from "./common";
import { markMessengerDirty } from "./messenger";
import type { userCreateSchema, userUpdateSchema } from "@/lib/schemas";
import type { z } from "zod";

const userSelect = {
  id: true, email: true, name: true, role: true, isActive: true, totpEnabled: true, lastLoginAt: true, createdAt: true,
  permissions: { select: { permission: true, effect: true } },
  memberships: { select: { legalEntityId: true } },
} as const;

/** Чувствительные права: их нельзя получить через назначение роли, если их нет у назначающего. */
const SENSITIVE = (p: string) => /^(finance|investments|recipes)\./.test(p) || ["users.manage", "settings.manage", "integrations.manage", "staff.pay", "audit.view", "ai.use"].includes(p);

/**
 * Защита от эскалации прав: не-собственник не может выдать разрешение шире собственных.
 * Роль можно назначить, если она не даёт чувствительных прав сверх собственных
 * (администратор заводит продавцов, пекарей, кладовщиков и курьеров, но не финансовые роли и не технологов).
 */
function assertNoEscalation(ctx: AuthCtx, role?: string, allows: string[] = []) {
  if (ctx.user.role === "OWNER") return;
  const fromRole = (role ? ROLE_PERMISSIONS[role as RoleCode] ?? [] : []).filter((p) => SENSITIVE(p));
  const wanted = [...fromRole, ...allows];
  const extra = wanted.filter((p) => !ctx.permissions.has(p as never));
  if (extra.length) throw forbidden(`Нельзя выдать права шире собственных: ${extra.join(", ")}`);
}

export async function listUsers(ctx: AuthCtx) {
  assertPerm(ctx, "users.manage");
  const users = await db.user.findMany({ select: userSelect, orderBy: { createdAt: "asc" } });
  return serialize(users).map((u) => ({ ...u, legalEntityIds: u.memberships.map((m) => m.legalEntityId) }));
}

/** Список сотрудников для выбора ответственных: доступен всем, кто редактирует данные. */
export async function listAssignees(ctx: AuthCtx) {
  assertPerm(ctx, "dashboard.view");
  return db.user.findMany({ where: { isActive: true }, select: { id: true, name: true, role: true }, orderBy: { name: "asc" } });
}

export async function createUser(ctx: AuthCtx, input: z.infer<typeof userCreateSchema>) {
  assertPerm(ctx, "users.manage");
  if (input.role === "OWNER" && ctx.user.role !== "OWNER") throw badRequest("Назначить собственника может только собственник");
  assertNoEscalation(ctx, input.role);
  const problem = passwordProblems(input.password);
  if (problem) throw badRequest(problem);
  if (await db.user.findUnique({ where: { email: input.email } })) throw conflict("Пользователь с таким email уже есть");
  const user = await db.user.create({
    data: {
      email: input.email,
      name: input.name,
      role: input.role,
      passwordHash: await hashPassword(input.password),
      mustChangePassword: true,
      memberships: { create: input.legalEntityIds.map((legalEntityId) => ({ legalEntityId })) },
    },
    select: userSelect,
  });
  await audit(ctx, "user.created", "user", user.id, { summary: `Создан пользователь ${user.email} (${user.role})`, after: user });
  markMessengerDirty();
  return serialize(user);
}

export async function updateUser(ctx: AuthCtx, id: string, input: z.infer<typeof userUpdateSchema>) {
  assertPerm(ctx, "users.manage");
  const before = await db.user.findUnique({ where: { id }, select: userSelect });
  if (!before) throw notFound("Пользователь не найден");
  // Учётные записи собственников меняет только собственник; назначить роль собственника — тоже.
  if (ctx.user.role !== "OWNER" && (before.role === "OWNER" || input.role === "OWNER")) {
    throw forbidden("Изменять учётные записи собственников может только собственник");
  }
  if (id === ctx.user.id && input.permissions) throw badRequest("Нельзя менять собственные разрешения");
  assertNoEscalation(ctx, input.role !== before.role ? input.role : undefined, input.permissions
    ?.filter((p) => p.effect === "ALLOW" && !before.permissions.some((b) => b.permission === p.permission && b.effect === "ALLOW"))
    .map((p) => p.permission));
  if (id === ctx.user.id && (input.isActive === false || (input.role && input.role !== before.role))) {
    throw badRequest("Нельзя заблокировать себя или сменить собственную роль");
  }
  if (input.permissions?.some((p) => !isPermission(p.permission))) throw badRequest("Неизвестное разрешение");
  if (input.resetPassword) {
    const problem = passwordProblems(input.resetPassword);
    if (problem) throw badRequest(problem);
  }
  await db.$transaction(async (tx) => {
    await tx.user.update({
      where: { id },
      data: {
        name: input.name,
        role: input.role,
        isActive: input.isActive,
        ...(input.resetPassword ? { passwordHash: await hashPassword(input.resetPassword), mustChangePassword: true } : {}),
      },
    });
    if (input.permissions) {
      await tx.userPermission.deleteMany({ where: { userId: id } });
      await tx.userPermission.createMany({ data: input.permissions.map((p) => ({ userId: id, ...p })) });
    }
    if (input.legalEntityIds) {
      await tx.userLegalEntity.deleteMany({ where: { userId: id } });
      await tx.userLegalEntity.createMany({ data: input.legalEntityIds.map((legalEntityId) => ({ userId: id, legalEntityId })) });
    }
    if (input.isActive === false || input.resetPassword || input.role) {
      await tx.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
    }
  });
  const after = await db.user.findUniqueOrThrow({ where: { id }, select: userSelect });
  await audit(ctx, "user.updated", "user", id, {
    summary: `Изменён пользователь ${after.email}${input.resetPassword ? " (сброшен пароль)" : ""}`,
    before,
    after,
  });
  markMessengerDirty();
  return serialize(after);
}

export async function savePreferences(ctx: AuthCtx, widgets: string[]) {
  await db.user.update({ where: { id: ctx.user.id }, data: { dashboardWidgets: widgets } });
  return { ok: true };
}
