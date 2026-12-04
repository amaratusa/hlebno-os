import { factorRequired } from "../auth/privileged-policy";
import { assignedOutlet, assertOutlet } from "../auth/outlet-scope";
import { db } from "../db";
import { audit } from "../audit";
import { assertPerm, canManageTerminal, type AuthCtx } from "../auth/context";
export { canManageTerminal };
import { hashToken, randomToken } from "../auth/crypto";
import { ALL_ENTITIES_ROLES, resolvePermissions } from "../auth/permissions";
import { verifyPassword } from "../auth/password";
import { AppError, badRequest, forbidden, notFound, unauthorized } from "../errors";
import { hitShared } from "../rate-limit";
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
  const wait = await hitShared(`terminal-pin:${t.id}`, TERMINAL_PIN_LIMIT);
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
    const wait = await hitShared(`unlock-pass:${ctx.user.id}`, { limit: 8, windowMs: 5 * 60_000 });
    if (wait !== null) throw new AppError(429, `Слишком много попыток. Повторите через ${Math.ceil(wait / 60)} мин`, "rate_limited");
    const u = await db.user.findUniqueOrThrow({ where: { id: ctx.user.id } });
    if (!(await verifyPassword(input.password, u.passwordHash))) throw badRequest("Неверный пароль");
  } else throw badRequest("Введите PIN");
  return { ok: true };
}

function assertTerminalManager(ctx: AuthCtx) {
  if (!canManageTerminal(ctx)) throw forbidden("Режим кассы включает и выключает только руководитель: владелец, управляющий или администратор");
}

/** Можно ли входить руководителю с экрана кассы по паролю. */
export function canManagerLoginOnTerminal(role: RoleCode, overrides: { permission: string; effect: "ALLOW" | "DENY" }[]) {
  const p = resolvePermissions(role, overrides);
  return p.has("pos.approve") || p.has("settings.manage") || p.has("users.manage");
}

// ───────────────────────── Управление кассами ─────────────────────────

function dto(t: { id: string; name: string; outletId: string; idleLockMin: number; kind?: string; createdAt: Date; lastSeenAt: Date; outlet: { name: string }; createdBy: { name: string } | null }, currentId: string | null) {
  return { id: t.id, name: t.name, kind: t.kind === "DESKTOP" ? "DESKTOP" : "BROWSER", outletId: t.outletId, outletName: t.outlet.name, idleLockMin: t.idleLockMin, createdAt: t.createdAt, lastSeenAt: t.lastSeenAt, createdBy: t.createdBy?.name ?? null, current: t.id === currentId };
}

export async function listTerminals(ctx: AuthCtx, currentToken: string | null) {
  assertPerm(ctx, "settings.manage");
  const point = await assignedOutlet(ctx);
  const device = await readTerminal(currentToken);
  const current = device && ctx.legalEntityIds.includes(device.legalEntityId) && (!point || device.outletId === point.id) ? device : null;
  const rows = await db.posTerminal.findMany({
    where: { legalEntityId: { in: ctx.legalEntityIds }, outletId: point?.id, revokedAt: null },
    include: { outlet: { select: { name: true } }, createdBy: { select: { name: true } } },
    orderBy: [{ outletId: "asc" }, { createdAt: "asc" }],
  });
  return { current: current ? { id: current.id, name: current.name, outletName: current.outletName } : null, terminals: rows.map((t) => dto(t, current?.id ?? null)) };
}

/** Сделать этот браузер кассой точки. Прежняя касса в этом браузере (если была) отключается. */
export async function registerTerminal(ctx: AuthCtx, input: { outletId: string; name?: string | null; idleLockMin?: number | null }, currentToken: string | null) {
  assertTerminalManager(ctx);
  const outlet = await db.outlet.findUnique({ where: { id: input.outletId } });
  if (!outlet) throw notFound("Точка не найдена");
  await assertOutlet(ctx, outlet.id, outlet.legalEntityId);
  const prev = await readTerminal(currentToken);
  if (prev) {
    await assertOutlet(ctx, prev.outletId, prev.legalEntityId);
    await revokeById(ctx, prev.id, "Касса в этом браузере заменена");
  }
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
  await assertOutlet(ctx, t.outletId, t.legalEntityId);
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
  await assertOutlet(ctx, t.outletId, t.legalEntityId);
  await revokeById(ctx, id, `Касса отключена: ${t.name}`);
  return { ok: true };
}

/** Попытки подтвердить выключение кассы паролем руководителя (с одной кассы). */
const TERMINAL_OFF_LIMIT = { limit: 10, windowMs: 5 * 60_000 };

/** Проверка email и пароля руководителя прямо на экране кассы (без входа в его кабинет). */
async function verifyManager(t: TerminalRecord, email: string, password: string, ip: string | null) {
  const wait = (await hitShared(`terminal-off:${t.id}`, TERMINAL_OFF_LIMIT)) ?? (await hitShared(`loginEmail:${email.toLowerCase()}`, { limit: 10, windowMs: 15 * 60_000 }));
  if (wait !== null) throw new AppError(429, `Слишком много попыток. Повторите через ${Math.ceil(wait / 60)} мин`, "rate_limited");
  const user = await db.user.findUnique({ where: { email: email.trim().toLowerCase() }, include: { permissions: true, memberships: true } });
  const ok = !!user && user.isActive && !(user.lockedUntil && user.lockedUntil.getTime() > Date.now()) && (await verifyPassword(password, user.passwordHash));
  if (!user || !ok) {
    await audit(null, "pos.terminal.off_failed", "posTerminal", t.id, { summary: `Неудачная попытка выключить режим кассы: ${email}${ip ? ` (${ip})` : ""}` });
    throw badRequest("Неверный email или пароль руководителя");
  }
  const role = user.role as RoleCode;
  const perms = resolvePermissions(role, user.permissions);
  const sameEntity = ALL_ENTITIES_ROLES.includes(role) || user.memberships.some((m) => m.legalEntityId === t.legalEntityId);
  if (!(perms.has("settings.manage") || perms.has("pos.approve")) || !sameEntity) {
    throw forbidden("Выключить режим кассы может только руководитель этой точки: владелец, управляющий или администратор");
  }
  if (role === "OUTLET_MANAGER" && !(await db.employee.findFirst({
    where: { userId: user.id, status: "ACTIVE", legalEntityId: t.legalEntityId, outletId: t.outletId }, select: { id: true },
  }))) throw forbidden("Выключить режим кассы может только управляющий этой точки");
  if (user.totpEnabled || factorRequired(role)) throw forbidden("У этой учётной записи включена 2FA: нажмите «Вход для руководителя», войдите с кодом и выключите режим кассы в меню кассы");
  return user;
}

/**
 * Вернуть этот браузер в обычный режим. Только руководитель: вошедший на этой кассе по паролю
 * («Вход для руководителя») или подтвердивший действие своим email и паролем. Кассир по PIN выключить режим не может —
 * ни кнопкой, ни прямым запросом. На демо-стенде действует то же правило: гость (владелец) подтверждает своим паролем.
 */
export async function forgetCurrentTerminal(ctx: AuthCtx | null, token: string | null, creds?: { email?: string | null; password?: string | null } | null, ip: string | null = null) {
  const t = await readTerminal(token);
  if (!t) return { ok: true };
  let actor: AuthCtx | null = null;
  if (canManageTerminal(ctx) && ctx.legalEntityIds.includes(t.legalEntityId)) {
    await assertOutlet(ctx, t.outletId, t.legalEntityId);
    actor = ctx;
  } else if (creds?.email && creds.password) {
    const u = await verifyManager(t, creds.email, creds.password, ip);
    actor = { user: { id: u.id } as AuthCtx["user"], ip } as AuthCtx;
  } else {
    throw ctx && !ctx.viaPin && !ctx.twoFactorPending
      ? forbidden("Выключить режим кассы может только руководитель: владелец, управляющий или администратор")
      : unauthorized("Выключить режим кассы может только руководитель — введите его email и пароль");
  }
  await revokeById(actor, t.id, `Режим кассы выключен на этом браузере: ${t.name}`);
  return { ok: true };
}

/** Выход после Z-отчёта: на кассе не остаётся ничьего кабинета. */
export async function endTerminalSession(ctx: AuthCtx) {
  if (!ctx.terminal) return false;
  await db.session.update({ where: { id: ctx.sessionId }, data: { revokedAt: new Date() } });
  await audit(ctx, "pos.terminal.logout", "session", ctx.sessionId, { summary: "Смена закрыта — выход с кассы" });
  return true;
}
