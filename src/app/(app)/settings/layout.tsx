import { getServerCtx } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { SettingsNav } from "./settings-nav";

export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getServerCtx();
  return (
    <>
      <SettingsNav users={!!ctx && can(ctx, "users.manage")} company={!!ctx && can(ctx, "settings.manage")} payments={!!ctx && can(ctx, "integrations.manage")} />
      {children}
    </>
  );
}
