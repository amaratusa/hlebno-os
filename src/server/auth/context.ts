import { db } from "../db";
import { forbidden, unauthorized } from "../errors";
import { hashToken } from "./crypto";
import { ALL_ENTITIES_ROLES, pinSessionPermissions, resolvePermissions, type Permission } from "./permissions";
import { factorRequired, PENDING_MS } from "./privileged-policy";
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
  twoFactorSetupRequired?: boolean;
  stepUpAt?: Date | null;
  /** Сессия открыта на кассовом компьютере точки (вход по PIN или вход руководителя с экрана кассы). */
  terminal?: { id: string; outletId: string } | null;
  posSessionOutletId?: string;
  /** Вход по PIN: права урезаны до кассовых, кабинет системы на кассе не открывается. */
  viaPin?: boolean;
  /** Рядовой сотрудник с правом кассы вне кассы точки: касса ему доступна только на кассовом компьютере по PIN. */
  posOnTerminal?: boolean;
}

/**
 * Касса в обычном кабинете (телефон, любой браузер не-кассы) — только руководителям: владелец, директор, управляющий
 * (`pos.approve` или `settings.manage`). Рядовые сотрудники работают в кассе только на кассовом компьютере точки по PIN.
 */
export function posOnlyOnTerminal(perms: Set<Permission>): boolean {
  return perms.has("pos.use") && !perms.has("pos.approve") && !perms.has("settings.manage");
}
export function cabinetPermissions(perms: Set<Permission>): Set<Permission> {
  if (posOnlyOnTerminal(perms)) perms.delete("pos.use");
  return perms;
}

export async function resolveSession(token: string | undefined | null, ip: string | null = null): Promise<AuthCtx | null> {
  if (!token || token.length < 20 || token.length > 200) return null;
  const session = await db.session.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: { include: { permissions: true, memberships: true } }, terminal: { select: { id: true, outletId: true, revokedAt: true } } },
  });
  if (!session || session.revokedAt) return null;
  // Касса отключена — входы по PIN на ней больше не действуют.
  if (session.viaPin && (!session.terminal || session.terminal.revokedAt)) return null;
  const now = Date.now();
  if (session.expiresAt.getTime() < now) return null;
  if (now - session.lastSeenAt.getTime() > SESSION_IDLE_MS) return null;
  const u = session.user;
  if (!u.isActive) return null;
  if (now - session.lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
    await db.session.update({ where: { id: session.id }, data: { lastSeenAt: new Date() } });
  }
  const role = u.role as RoleCode;
  const required = factorRequired(role);
  const twoFactorSetupRequired = required && !u.totpEnabled;
  const twoFactorPending = session.twoFactorPending || (required && !session.secondFactorAt);
  if ((twoFactorPending && required && now - session.createdAt.getTime() > PENDING_MS) || (required && session.viaPin)) return null;
  let legalEntityIds: string[];
  if (ALL_ENTITIES_ROLES.includes(role)) {
    legalEntityIds = (await db.legalEntity.findMany({ select: { id: true } })).map((e) => e.id);
  } else {
    legalEntityIds = u.memberships.map((m) => m.legalEntityId);
  }
  const base = resolvePermissions(role, u.permissions);
  const posOnTerminal = !session.viaPin && posOnlyOnTerminal(base);
  return {
    sessionId: session.id,
    user: { id: u.id, email: u.email, name: u.name, role, totpEnabled: u.totpEnabled, mustChangePassword: u.mustChangePassword },
    permissions: twoFactorPending ? new Set() : session.viaPin ? pinSessionPermissions(base) : cabinetPermissions(base),
    posOnTerminal,
    legalEntityIds,
    ip,
    twoFactorPending,
    twoFactorSetupRequired,
    stepUpAt: session.stepUpAt,
    terminal: session.terminal && !session.terminal.revokedAt ? { id: session.terminal.id, outletId: session.terminal.outletId } : null,
    viaPin: session.viaPin,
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

/**
 * Кто управляет режимом кассы (включает и выключает его на браузере): владелец, администратор, управляющий —
 * вошедшие по паролю. Вход по PIN этого права не даёт, даже если у сотрудника есть «подтверждение на кассе».
 */
export function canManageTerminal(ctx: AuthCtx | null | undefined): ctx is AuthCtx {
  if (!ctx || ctx.viaPin || ctx.twoFactorPending) return false;
  return ctx.permissions.has("settings.manage") || ctx.permissions.has("pos.approve");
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
