import { cookies } from "next/headers";
import { AppShell } from "@/components/shell/app-shell";
import { requireServerCtx } from "@/server/auth/server-ctx";
import { listOutlets } from "@/server/services/org";
import { notifications } from "@/server/services/misc";
import { me } from "@/server/services/auth";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireServerCtx();
  const store = await cookies();
  const [outlets, notices, profile] = await Promise.all([listOutlets(ctx), notifications(ctx), me(ctx)]);
  const current = store.get("hos_outlet")?.value || null;
  return (
    <AppShell
      user={{ name: ctx.user.name, email: ctx.user.email, role: ctx.user.role }}
      permissions={[...ctx.permissions]}
      outlets={outlets.map((o) => ({ id: o.id, name: o.name }))}
      currentOutletId={outlets.some((o) => o.id === current) ? current : null}
      notices={notices}
      collapsed={store.get("hos_sidebar")?.value === "1"}
      twoFactorRecommended={profile.twoFactorRecommended}
      mustChangePassword={ctx.user.mustChangePassword}
    >
      {children}
    </AppShell>
  );
}
