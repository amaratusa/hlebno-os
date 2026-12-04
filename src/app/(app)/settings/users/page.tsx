import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { listUsers } from "@/server/services/users";
import { listLegalEntities } from "@/server/services/org";
import { ROLES } from "@/lib/labels";
import { PERMISSIONS, ROLE_PERMISSIONS, ALL_PERMISSIONS, PRIVILEGED_ROLES, roleCanHoldPermission } from "@/server/auth/permissions";
import { UsersView } from "./users-view";

export const metadata: Metadata = { title: "Пользователи и роли" };

export default async function UsersPage() {
  const ctx = await requirePagePerm("users.manage");
  const [users, entities] = await Promise.all([listUsers(ctx), listLegalEntities(ctx)]);
  return (
    <UsersView
      users={users}
      entities={entities.map((e) => ({ value: e.id, label: e.name }))}
      permissions={PERMISSIONS}
      rolePermissions={ROLE_PERMISSIONS}
      protectedRoles={PRIVILEGED_ROLES}
      deniedByRole={Object.fromEntries(ROLES.map((r) => [r, ALL_PERMISSIONS.filter((p) => !roleCanHoldPermission(r, p))]))}
      me={{ id: ctx.user.id, isOwner: ctx.user.role === "OWNER" }}
    />
  );
}
