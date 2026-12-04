import { assertFreshFactor } from "../auth/privileged-policy";
import { assignedOutlet } from "../auth/outlet-scope";
import { db } from "../db";
import { audit } from "../audit";
import { assertPerm, type AuthCtx } from "../auth/context";
import { hashPassword, passwordProblems } from "../auth/password";
import { isPermission } from "../auth/permissions";
import { assertNewOverrides, assertUserDelegation } from "../auth/delegation";
import { badRequest, conflict, notFound } from "../errors";
import { serialize } from "./common";
import { markMessengerDirty } from "./messenger";
import type { userCreateSchema, userUpdateSchema } from "@/lib/schemas";
import type { z } from "zod";

const userSelect = {
  id: true, email: true, name: true, role: true, isActive: true, totpEnabled: true, lastLoginAt: true, createdAt: true,
  permissions: { select: { permission: true, effect: true } },
  memberships: { select: { legalEntityId: true } },
} as const;

export async function listUsers(ctx: AuthCtx) {
  assertPerm(ctx, "users.manage");
  const users = await db.user.findMany({ select: userSelect, orderBy: { createdAt: "asc" } });
  return serialize(users).map((u) => ({ ...u, legalEntityIds: u.memberships.map((m) => m.legalEntityId) }));
}

/** Список сотрудников для выбора ответственных: доступен всем, кто редактирует данные. */
export async function listAssignees(ctx: AuthCtx) {
  assertPerm(ctx, "dashboard.view");
  const point = await assignedOutlet(ctx);
  return db.user.findMany({ where: { isActive: true, ...(point ? { employee: { outletId: point.id, legalEntityId: point.legalEntityId, status: "ACTIVE" } } : {}) }, select: { id: true, name: true, role: true }, orderBy: { name: "asc" } });
}

export async function createUser(ctx: AuthCtx, input: z.infer<typeof userCreateSchema>) {
  assertPerm(ctx, "users.manage");
  if (input.role === "OWNER" && ctx.user.role !== "OWNER") throw badRequest("Назначить собственника может только собственник");
  assertUserDelegation(ctx, { role: input.role, permissions: [], memberships: input.legalEntityIds.map((legalEntityId) => ({ legalEntityId })) });
  const problem = passwordProblems(input.password);
  if (problem) throw badRequest(problem);
  if (await db.user.findUnique({ where: { email: input.email } })) throw conflict("Пользователь с таким email уже есть");
  assertFreshFactor(ctx);
  const passwordHash = await hashPassword(input.password);
  const user = await db.$transaction(async (tx) => {
    const user = await tx.user.create({
    data: {
      email: input.email,
      name: input.name,
      role: input.role,
      passwordHash,
      mustChangePassword: true,
      memberships: { create: input.legalEntityIds.map((legalEntityId) => ({ legalEntityId })) },
    },
    select: userSelect,
  });
    await audit(ctx, "user.created", "user", user.id, { summary: `Создан пользователь ${user.email} (${user.role})`, after: user }, tx);
    return user;
  });
  markMessengerDirty();
  return serialize(user);
}

export async function updateUser(ctx: AuthCtx, id: string, input: z.infer<typeof userUpdateSchema>) {
  assertPerm(ctx, "users.manage");
  const before = await db.user.findUnique({ where: { id }, select: { ...userSelect, updatedAt: true } });
  if (!before) throw notFound("Пользователь не найден");
  if (id === ctx.user.id) {
    if (input.permissions || input.legalEntityIds || input.resetPassword) throw badRequest("Для своей учётной записи используйте настройки профиля");
  } else {
    assertNewOverrides(ctx, before, {
      role: input.role ?? before.role,
      permissions: input.permissions ?? before.permissions,
      memberships: input.legalEntityIds?.map((legalEntityId) => ({ legalEntityId })) ?? before.memberships,
    });
  }
  if (id === ctx.user.id && (input.isActive === false || (input.role && input.role !== before.role))) {
    throw badRequest("Нельзя заблокировать себя или сменить собственную роль");
  }
  if (input.permissions?.some((p) => !isPermission(p.permission))) throw badRequest("Неизвестное разрешение");
  if (input.resetPassword) {
    const problem = passwordProblems(input.resetPassword);
    if (problem) throw badRequest(problem);
  }
  if (input.role || input.permissions || input.legalEntityIds || input.resetPassword || input.isActive !== undefined) assertFreshFactor(ctx);
  const nextHash = input.resetPassword ? await hashPassword(input.resetPassword) : null;
  const after = await db.$transaction(async (tx) => {
    await tx.user.update({
      where: { id, updatedAt: before.updatedAt },
      data: {
        name: input.name,
        role: input.role,
        isActive: input.isActive,
        ...(nextHash ? { passwordHash: nextHash, mustChangePassword: true } : {}),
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
    if (input.isActive === false || input.resetPassword || input.role || input.permissions || input.legalEntityIds) {
      await tx.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
    }
    const after = await tx.user.findUniqueOrThrow({ where: { id }, select: userSelect });
    await audit(ctx, "user.updated", "user", id, {
      summary: `Изменён пользователь ${after.email}${input.resetPassword ? " (сброшен пароль)" : ""}`,
      before,
      after,
    }, tx);
    return after;
  });
  markMessengerDirty();
  return serialize(after);
}

export async function savePreferences(ctx: AuthCtx, widgets: string[]) {
  await db.user.update({ where: { id: ctx.user.id }, data: { dashboardWidgets: widgets } });
  return { ok: true };
}
