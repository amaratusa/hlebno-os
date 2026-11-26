import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { resolveSession, SESSION_COOKIE, type AuthCtx } from "./context";
import type { Permission } from "./permissions";

/** Контекст для серверных компонентов. */
export async function getServerCtx(): Promise<AuthCtx | null> {
  const store = await cookies();
  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0].trim() ?? null;
  return resolveSession(store.get(SESSION_COOKIE)?.value, ip);
}

export async function requireServerCtx(): Promise<AuthCtx> {
  const ctx = await getServerCtx();
  if (!ctx) redirect("/login");
  if (ctx.twoFactorPending) redirect("/login?step=2fa");
  return ctx;
}

export async function requirePagePerm(p: Permission): Promise<AuthCtx> {
  const ctx = await requireServerCtx();
  if (!ctx.permissions.has(p)) redirect(`/forbidden?need=${encodeURIComponent(p)}`);
  return ctx;
}

/** Доступ к странице при наличии любого из разрешений. */
export async function requirePageAny(...perms: Permission[]): Promise<AuthCtx> {
  const ctx = await requireServerCtx();
  if (!perms.some((p) => ctx.permissions.has(p))) redirect(`/forbidden?need=${encodeURIComponent(perms.join(" | "))}`);
  return ctx;
}
