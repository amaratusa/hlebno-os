import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { listUsers } from "@/server/services/users";
import { listLegalEntities } from "@/server/services/org";
import { PERMISSIONS, ROLE_PERMISSIONS } from "@/server/auth/permissions";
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
      me={{ id: ctx.user.id, isOwner: ctx.user.role === "OWNER" }}
    />
  );
}
