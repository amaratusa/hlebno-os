import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/shell/app-shell";
import { requireServerCtx } from "@/server/auth/server-ctx";
import { listOutlets } from "@/server/services/org";
import { notifications } from "@/server/services/misc";
import { me } from "@/server/services/auth";
import { unreadSummary } from "@/server/services/messenger";
import { isPinAllowedPath } from "@/lib/pos/terminal";
import { PinBlocked } from "@/components/shell/pin-blocked";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireServerCtx();
  const store = await cookies();
  // Разделы, открытые поверх кассы (во фрейме шторки), показываются без меню и шапки системы.
  const h = await headers();
  const embedded = h.get("sec-fetch-dest") === "iframe";
  // Кассир, вошедший по PIN на кассе точки, не попадает в кабинет системы напрямую — только в кассу.
  // Переход верхнего уровня: mode=navigate (через service worker dest приходит как "empty"), но не фрейм.
  if (ctx.viaPin && h.get("sec-fetch-mode") === "navigate" && !embedded) redirect("/pos");
  // Во фрейме кассы кассир по PIN открывает только разделы кассы («Мессенджер», «Мои задачи», «Ещё»).
  const pinBlocked = !!ctx.viaPin && !isPinAllowedPath(h.get("x-hos-path"));
  const [outlets, notices, profile, unread] = await Promise.all([listOutlets(ctx), notifications(ctx), me(ctx), unreadSummary(ctx)]);
  const current = store.get("hos_outlet")?.value || null;
  return (
    <AppShell
      user={{ name: ctx.user.name, email: ctx.user.email, role: ctx.user.role }}
      permissions={[...ctx.permissions]}
      outlets={outlets.map((o) => ({ id: o.id, name: o.name }))}
      currentOutletId={outlets.some((o) => o.id === current) ? current : null}
      notices={notices}
      collapsed={store.get("hos_sidebar")?.value === "1"}
      unreadMessages={unread.total}
      twoFactorRecommended={profile.twoFactorRecommended}
      mustChangePassword={ctx.user.mustChangePassword}
      embedded={embedded}
      pinSession={!!ctx.viaPin}
    >
      {pinBlocked ? <PinBlocked /> : children}
    </AppShell>
  );
}
