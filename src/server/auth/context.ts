import { db } from "../db";
import { forbidden, unauthorized } from "../errors";
import { hashToken } from "./crypto";
import { ALL_ENTITIES_ROLES, resolvePermissions, type Permission } from "./permissions";
import type { RoleCode } from "@/lib/labels";

export const SESSION_COOKIE = "hos_session";
export const SESSION_TTL_MS = 7 * 24 * 3600 * 1000;
export const SESSION_IDLE_MS = 24 * 3600 * 1000;
const TOUCH_INTERVAL_MS = 5 * 60 * 1000;

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: RoleCode;
  totpEnabled: boolean;
  mustChangePassword: boolean;
}

export interface AuthCtx {
  sessionId: string;
  user: AuthUser;
  permissions: Set<Permission>;
  legalEntityIds: string[];
  ip: string | null;
  twoFactorPending: boolean;
}

export async function resolveSession(token: string | undefined | null, ip: string | null = null): Promise<AuthCtx | null> {
  if (!token || token.length < 20 || token.length > 200) return null;
  const session = await db.session.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: { include: { permissions: true, memberships: true } } },
  });
  if (!session || session.revokedAt) return null;
  const now = Date.now();
  if (session.expiresAt.getTime() < now) return null;
  if (now - session.lastSeenAt.getTime() > SESSION_IDLE_MS) return null;
  const u = session.user;
  if (!u.isActive) return null;
  if (now - session.lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
    await db.session.update({ where: { id: session.id }, data: { lastSeenAt: new Date() } });
  }
  const role = u.role as RoleCode;
  let legalEntityIds: string[];
  if (ALL_ENTITIES_ROLES.includes(role)) {
    legalEntityIds = (await db.legalEntity.findMany({ select: { id: true } })).map((e) => e.id);
  } else {
    legalEntityIds = u.memberships.map((m) => m.legalEntityId);
  }
  return {
    sessionId: session.id,
    user: { id: u.id, email: u.email, name: u.name, role, totpEnabled: u.totpEnabled, mustChangePassword: u.mustChangePassword },
    permissions: resolvePermissions(role, u.permissions),
    legalEntityIds,
    ip,
    twoFactorPending: session.twoFactorPending,
  };
}

export function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

export function clientIp(req: Request): string | null {
  const xf = req.headers.get("x-forwarded-for");
  if (xf) return xf.split(",")[0].trim().slice(0, 64);
  return req.headers.get("x-real-ip");
}

export async function ctxFromRequest(req: Request): Promise<AuthCtx | null> {
  return resolveSession(readCookie(req.headers.get("cookie"), SESSION_COOKIE), clientIp(req));
}

export function can(ctx: AuthCtx | null, p: Permission): boolean {
  return !!ctx && !ctx.twoFactorPending && ctx.permissions.has(p);
}

export function assertPerm(ctx: AuthCtx | null, ...perms: Permission[]): asserts ctx is AuthCtx {
  if (!ctx || ctx.twoFactorPending) throw unauthorized();
  for (const p of perms) if (!ctx.permissions.has(p)) throw forbidden();
}

export function assertAnyPerm(ctx: AuthCtx | null, ...perms: Permission[]): asserts ctx is AuthCtx {
  if (!ctx || ctx.twoFactorPending) throw unauthorized();
  if (!perms.some((p) => ctx.permissions.has(p))) throw forbidden();
}

export function assertEntity(ctx: AuthCtx, legalEntityId: string) {
  if (!ctx.legalEntityIds.includes(legalEntityId)) throw forbidden("Нет доступа к данным этого юрлица");
}

export function cookieOptions(maxAgeSec: number) {
  const secure = process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE === "true" : process.env.NODE_ENV === "production";
  return `Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure ? "; Secure" : ""}`;
}
