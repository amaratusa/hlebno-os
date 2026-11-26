import type { Metadata } from "next";
import { requireServerCtx } from "@/server/auth/server-ctx";
import { listSessions } from "@/server/services/auth";
import { PRIVILEGED_ROLES } from "@/server/auth/permissions";
import { ProfileView } from "./profile-view";

export const metadata: Metadata = { title: "Профиль и безопасность" };

export default async function SettingsPage() {
  const ctx = await requireServerCtx();
  const sessions = await listSessions(ctx);
  return (
    <ProfileView
      user={{ name: ctx.user.name, email: ctx.user.email, role: ctx.user.role, totpEnabled: ctx.user.totpEnabled, mustChangePassword: ctx.user.mustChangePassword }}
      privileged={PRIVILEGED_ROLES.includes(ctx.user.role)}
      sessions={sessions.map((s) => ({ ...s, createdAt: s.createdAt.toISOString(), lastSeenAt: s.lastSeenAt.toISOString(), expiresAt: s.expiresAt.toISOString() }))}
    />
  );
}
