import { db } from "../db";
import { audit } from "../audit";
import { assertEntity, assertPerm, type AuthCtx } from "../auth/context";
import { hashToken, randomToken } from "../auth/crypto";
import { ALL_ENTITIES_ROLES, resolvePermissions } from "../auth/permissions";
import { verifyPassword } from "../auth/password";
import { AppError, badRequest, forbidden, notFound, unauthorized } from "../errors";
import { hit } from "../rate-limit";
import { isDemo } from "../demo";
import { checkPin } from "./pos";
import { DEFAULT_IDLE_LOCK_MIN, PIN_SESSION_TTL_MS } from "@/lib/pos/terminal";
import { ROLE_LABELS, type RoleCode } from "@/lib/labels";

/**
 * Кассовый компьютер точки («Касса точки»).
 * Руководитель отмечает браузер как кассу: в браузер кладётся секрет (httpOnly-cookie), в БД — его хэш.
 * На таком браузере стартовый экран — «Добро пожаловать» со списком кассиров точки; вход по имени и PIN
 * создаёт отдельную сессию с кассовыми правами, привязанную к этой кассе.
 */

const TOUCH_MS = 10 * 60_000;
/** Попытки PIN с одной кассы (сверх лимита на сотрудника). */
const TERMINAL_PIN_LIMIT = { limit: 20, windowMs: 5 * 60_000 };

export interface TerminalRecord { id: string; name: string; outletId: string; legalEntityId: string; idleLockMin: number; outletName: string }

/** Касса по секрету из cookie (или null, если cookie нет, она чужая или касса отключена). */
export async function readTerminal(token: string | null | undefined): Promise<TerminalRecord | null> {
  if (!token || token.length < 20 || token.length > 200) return null;
  const t = await db.posTerminal.findUnique({ where: { tokenHash: hashToken(token) }, include: { outlet: { select: { name: true } } } });
  if (!t || t.revokedAt) return null;
  if (Date.now() - t.lastSeenAt.getTime() > TOUCH_MS) await db.posTerminal.update({ where: { id: t.id }, data: { lastSeenAt: new Date() } });
  return { id: t.id, name: t.name, outletId: t.outletId, legalEntityId: t.legalEntityId, idleLockMin: t.idleLockMin, outletName: t.outlet.name };
}

/** Кассиры точки для экрана входа: сотрудники юрлица с правом кассы и заданным PIN. Владелец и администраторы входят как руководители. */
async function terminalCashiers(t: TerminalRecord) {
  const users = await db.user.findMany({
    where: { isActive: true, posPinHash: { not: null }, memberships: { some: { legalEntityId: t.legalEntityId } }, role: { notIn: ALL_ENTITIES_ROLES } },
    include: { permissions: true },
    orderBy: { name: "asc" },
  });
  return users
    .filter((u) => resolvePermissions(u.role as RoleCode, u.permissions).has("pos.use"))
    .map((u) => ({ id: u.id, name: u.name, role: ROLE_LABELS[u.role as RoleCode] ?? u.role }));
}

export async function terminalState(token: string | null | undefined) {
  const t = await readTerminal(token);
  if (!t) return { terminal: null, cashiers: [], demo: isDemo() };
  return {
    terminal: { id: t.id, name: t.name, outletName: t.outletName, idleLockMin: t.idleLockMin },
    cashiers: await terminalCashiers(t),
    demo: isDemo(),
  };
}

/** Вход кассира с экрана «Добро пожаловать»: имя + PIN → сессия с кассовыми правами на этой кассе. */
export async function pinLogin(token: string | null | undefined, userId: string, pin: string, meta: { ip: string | null; userAgent: string | null; previousSessionToken?: string | null }) {
  const t = await readTerminal(token);
  if (!t) throw unauthorized("Этот компьютер не отмечен как касса точки");
  const wait = hit(`terminal-pin:${t.id}`, TERMINAL_PIN_LIMIT);
  if (wait !== null) throw new AppError(429, `Слишком много попыток с этой кассы. Повторите через ${Math.ceil(wait / 60)} мин`, "rate_limited");
  const cashiers = await terminalCashiers(t);
  const c = cashiers.find((x) => x.id === userId);
  if (!c) throw badRequest("Этот сотрудник не работает на кассе этой точки");
  await checkPin(userId, pin);
  // На кассе в каждый момент работает один человек: прежние сессии этой кассы завершаем.
  await db.session.updateMany({ where: { terminalId: t.id, revokedAt: null }, data: { revokedAt: new Date() } });
  if (meta.previousSessionToken) await db.session.updateMany({ where: { tokenHash: hashToken(meta.previousSessionToken), revokedAt: null }, data: { revokedAt: new Date() } });
  const sessionToken = randomToken();
  const session = await db.session.create({
    data: {
      tokenHash: hashToken(sessionToken), userId, terminalId: t.id, viaPin: true,
      expiresAt: new Date(Date.now() + PIN_SESSION_TTL_MS), ip: meta.ip, userAgent: meta.userAgent?.slice(0, 300) ?? null,
    },
  });
  await db.user.update({ where: { id: userId }, data: { lastLoginAt: new Date() } });
  await audit({ user: { id: userId } as AuthCtx["user"], ip: meta.ip }, "pos.terminal.login", "session", session.id, { summary: `Вход на кассу «${t.name}» по PIN: ${c.name}` });
  return { token: sessionToken, cashier: c, ttlSec: Math.floor(PIN_SESSION_TTL_MS / 1000) };
}

/** Разблокировка кассы после простоя: PIN (или пароль, если PIN не задан) того же сотрудника. */
export async function unlock(ctx: AuthCtx, input: { pin?: string | null; password?: string | null }) {
  if (!ctx.terminal) throw forbidden("Блокировка работает только на кассе точки");
  if (input.pin) {
    await checkPin(ctx.user.id, input.pin);
  } else if (input.password) {
    const wait = hit(`unlock-pass:${ctx.user.id}`, { limit: 8, windowMs: 5 * 60_000 });
    if (wait !== null) throw new AppError(429, `Слишком много попыток. Повторите через ${Math.ceil(wait / 60)} мин`, "rate_limited");
    const u = await db.user.findUniqueOrThrow({ where: { id: ctx.user.id } });
    if (!(await verifyPassword(input.password, u.passwordHash))) throw badRequest("Неверный пароль");
  } else throw badRequest("Введите PIN");
  return { ok: true };
}

/** Можно ли входить руководителю с экрана кассы по паролю. */
export function canManagerLoginOnTerminal(role: RoleCode, overrides: { permission: string; effect: "ALLOW" | "DENY" }[]) {
  const p = resolvePermissions(role, overrides);
  return p.has("pos.approve") || p.has("settings.manage") || p.has("users.manage");
}

// ───────────────────────── Управление кассами ─────────────────────────

function dto(t: { id: string; name: string; outletId: string; idleLockMin: number; createdAt: Date; lastSeenAt: Date; outlet: { name: string }; createdBy: { name: string } | null }, currentId: string | null) {
  return { id: t.id, name: t.name, outletId: t.outletId, outletName: t.outlet.name, idleLockMin: t.idleLockMin, createdAt: t.createdAt, lastSeenAt: t.lastSeenAt, createdBy: t.createdBy?.name ?? null, current: t.id === currentId };
}

export async function listTerminals(ctx: AuthCtx, currentToken: string | null) {
  assertPerm(ctx, "settings.manage");
  const current = await readTerminal(currentToken);
  const rows = await db.posTerminal.findMany({
    where: { legalEntityId: { in: ctx.legalEntityIds }, revokedAt: null },
    include: { outlet: { select: { name: true } }, createdBy: { select: { name: true } } },
    orderBy: [{ outletId: "asc" }, { createdAt: "asc" }],
  });
  return { current: current ? { id: current.id, name: current.name, outletName: current.outletName } : null, terminals: rows.map((t) => dto(t, current?.id ?? null)) };
}

/** Сделать этот браузер кассой точки. Прежняя касса в этом браузере (если была) отключается. */
export async function registerTerminal(ctx: AuthCtx, input: { outletId: string; name?: string | null; idleLockMin?: number | null }, currentToken: string | null) {
  assertPerm(ctx, "settings.manage");
  const outlet = await db.outlet.findUnique({ where: { id: input.outletId } });
  if (!outlet) throw notFound("Точка не найдена");
  assertEntity(ctx, outlet.legalEntityId);
  const prev = await readTerminal(currentToken);
  if (prev) await revokeById(ctx, prev.id, "Касса в этом браузере заменена");
  const count = await db.posTerminal.count({ where: { outletId: outlet.id, revokedAt: null } });
  const token = randomToken();
  const t = await db.posTerminal.create({
    data: {
      legalEntityId: outlet.legalEntityId, outletId: outlet.id, tokenHash: hashToken(token), createdById: ctx.user.id,
      name: input.name?.trim() || `Касса ${count + 1} · ${outlet.name}`,
      idleLockMin: input.idleLockMin ?? DEFAULT_IDLE_LOCK_MIN,
    },
    include: { outlet: { select: { name: true } }, createdBy: { select: { name: true } } },
  });
  await audit(ctx, "pos.terminal.created", "posTerminal", t.id, { summary: `Браузер отмечен как касса: ${t.name}` });
  return { terminal: dto(t, t.id), token };
}

export async function updateTerminal(ctx: AuthCtx, id: string, input: { name?: string | null; idleLockMin?: number | null }) {
  assertPerm(ctx, "settings.manage");
  const t = await db.posTerminal.findUnique({ where: { id } });
  if (!t || t.revokedAt) throw notFound("Касса не найдена");
  assertEntity(ctx, t.legalEntityId);
  const u = await db.posTerminal.update({
    where: { id },
    data: { ...(input.name?.trim() ? { name: input.name.trim() } : {}), ...(input.idleLockMin != null ? { idleLockMin: input.idleLockMin } : {}) },
    include: { outlet: { select: { name: true } }, createdBy: { select: { name: true } } },
  });
  await audit(ctx, "pos.terminal.updated", "posTerminal", id, { summary: `Касса «${u.name}»: блокировка через ${u.idleLockMin} мин` });
  return dto(u, null);
}

async function revokeById(ctx: AuthCtx | null, id: string, summary: string) {
  const now = new Date();
  await db.posTerminal.update({ where: { id }, data: { revokedAt: now } });
  // Все сессии на отключённой кассе завершаются (и по PIN, и вход руководителя).
  await db.session.updateMany({ where: { terminalId: id, revokedAt: null }, data: { revokedAt: now } });
  await audit(ctx, "pos.terminal.revoked", "posTerminal", id, { summary });
}

export async function revokeTerminal(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "settings.manage");
  const t = await db.posTerminal.findUnique({ where: { id } });
  if (!t || t.revokedAt) throw notFound("Касса не найдена");
  assertEntity(ctx, t.legalEntityId);
  await revokeById(ctx, id, `Касса отключена: ${t.name}`);
  return { ok: true };
}

/**
 * Вернуть этот браузер в обычный режим. В рабочей установке — только руководитель (settings.manage) на этой же кассе;
 * на демо-стенде — любой посетитель, чтобы режим было легко попробовать и выключить.
 */
export async function forgetCurrentTerminal(ctx: AuthCtx | null, token: string | null) {
  const t = await readTerminal(token);
  if (!t) return { ok: true };
  if (!isDemo()) {
    if (!ctx || ctx.twoFactorPending) throw unauthorized("Войдите как руководитель, чтобы отключить режим кассы");
    assertPerm(ctx, "settings.manage");
    assertEntity(ctx, t.legalEntityId);
  }
  await revokeById(ctx, t.id, `Режим кассы выключен на этом браузере: ${t.name}`);
  return { ok: true };
}

/** Выход после Z-отчёта: на кассе не остаётся ничьего кабинета. */
export async function endTerminalSession(ctx: AuthCtx) {
  if (!ctx.terminal) return false;
  await db.session.update({ where: { id: ctx.sessionId }, data: { revokedAt: new Date() } });
  await audit(ctx, "pos.terminal.logout", "session", ctx.sessionId, { summary: "Смена закрыта — выход с кассы" });
  return true;
}
