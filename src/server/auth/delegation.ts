import { forbidden } from "../errors";
import type { AuthCtx } from "./context";
import { ALL_ENTITIES_ROLES, PRIVILEGED_ROLES, resolvePermissions } from "./permissions";
import type { RoleCode } from "@/lib/labels";

type Target = {
  role: RoleCode;
  permissions: Parameters<typeof resolvePermissions>[1];
  memberships: { legalEntityId: string }[];
};

export function assertUserDelegation(ctx: AuthCtx, target: Target) {
  if (ctx.user.role === "OWNER") return;
  if (PRIVILEGED_ROLES.includes(target.role) || ALL_ENTITIES_ROLES.includes(target.role)) {
    throw forbidden("Управление привилегированной учётной записью доступно только собственнику");
  }
  if (target.memberships.some((m) => !ctx.legalEntityIds.includes(m.legalEntityId))) {
    throw forbidden("Нет доступа к членству сотрудника");
  }
  const sensitive = /^(finance|investments|recipes)\.|^(users\.manage|settings\.manage|integrations\.manage|staff\.pay|audit\.view|ai\.use|pos\.approve|earnings\.manage)$/;
  for (const p of resolvePermissions(target.role, target.permissions)) {
    if (sensitive.test(p) && !ctx.permissions.has(p)) throw forbidden("Нельзя управлять учётной записью с более широкими правами");
  }
}

export function assertNewOverrides(ctx: AuthCtx, before: Target, after: Target) {
  assertUserDelegation(ctx, before);
  assertUserDelegation(ctx, after);
  if (ctx.user.role === "OWNER") return;
  const previous = resolvePermissions(before.role, before.permissions);
  for (const p of resolvePermissions(after.role, after.permissions)) {
    // Business permissions included with an assignable role are allowed. Explicit grants
    // and removing an existing deny must not increase access beyond the operator's own.
    const viaRole = before.role !== after.role && resolvePermissions(after.role, []).has(p)
      && !after.permissions.some((o) => o.permission === p && o.effect === "ALLOW");
    if (!previous.has(p) && !ctx.permissions.has(p) && !viaRole) throw forbidden("Нельзя выдать права шире собственных");
  }
}
