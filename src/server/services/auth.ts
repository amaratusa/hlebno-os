import { db } from "../db";
import { audit } from "../audit";
import { AppError, badRequest, forbidden, unauthorized } from "../errors";
import { canManagerLoginOnTerminal } from "./terminal";
import { hashToken, randomToken, encrypt, decrypt } from "../auth/crypto";
import { dummyVerify, hashPassword, passwordProblems, verifyPassword } from "../auth/password";
import { generateTotpSecret, matchingTotpStep, otpauthUri, verifyTotp } from "../auth/totp";
import { SESSION_TTL_MS, type AuthCtx } from "../auth/context";
import { assertFreshFactor, factorRequired } from "../auth/privileged-policy";
import { hitShared, LIMITS } from "../rate-limit";
import { PRIVILEGED_ROLES } from "../auth/permissions";
import type { RoleCode } from "@/lib/labels";

const MAX_FAILED = 5;
const LOCK_MS = 15 * 60 * 1000;


export async function login(email: string, password: string, meta: { ip: string | null; userAgent: string | null; terminalId?: string | null; previousSessionToken?: string | null }) {
  const user = await db.user.findUnique({ where: { email: email.toLowerCase() }, include: { permissions: true } });
  if (!user || !user.isActive) {
    await dummyVerify(password);
    await audit(null, "auth.login_failed", "user", null, { summary: `Неудачный вход: ${email}` });
    throw unauthorized("Неверный email или пароль");
  }
  if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
    throw unauthorized("Слишком много попыток. Повторите через 15 минут");
  }
  const ok = await verifyPassword(password, user.passwordHash);
  if (!ok) {
    const failed = user.failedLogins + 1;
    await db.user.update({
      where: { id: user.id },
      data: { failedLogins: failed >= MAX_FAILED ? 0 : failed, lockedUntil: failed >= MAX_FAILED ? new Date(Date.now() + LOCK_MS) : null },
    });
    await audit(null, "auth.login_failed", "user", user.id, { summary: `Неверный пароль: ${email}` });
    throw unauthorized("Неверный email или пароль");
  }
  if (meta.terminalId && !canManagerLoginOnTerminal(user.role as RoleCode, user.permissions)) {
    throw forbidden("На кассе по паролю входят только руководители. Кассиры — по имени и PIN на экране «Добро пожаловать»");
  }
  await db.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() } });
  // Руководитель входит на кассе поверх кассира: сессия кассира на этом браузере завершается.
  if (meta.terminalId && meta.previousSessionToken) {
    await db.session.updateMany({ where: { tokenHash: hashToken(meta.previousSessionToken), revokedAt: null }, data: { revokedAt: new Date() } });
  }
  const token = randomToken();
  const twoFactorSetupRequired = factorRequired(user.role) && !user.totpEnabled;
  const session = await db.session.create({
    data: {
      tokenHash: hashToken(token),
      userId: user.id,
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
      twoFactorPending: user.totpEnabled || twoFactorSetupRequired,
      ip: meta.ip,
      userAgent: meta.userAgent?.slice(0, 300) ?? null,
      terminalId: meta.terminalId ?? null,
    },
  });
  await audit({ user: { id: user.id } as AuthCtx["user"], ip: meta.ip }, "auth.login", "session", session.id, {
    summary: `${twoFactorSetupRequired ? "Вход: ожидается настройка 2FA" : user.totpEnabled ? "Вход: ожидается код 2FA" : "Вход в систему"}${meta.terminalId ? " (руководитель на кассе точки)" : ""}`,
  });
  return { token, twoFactorRequired: user.totpEnabled, twoFactorSetupRequired };
}

export async function factorAttempt(ctx: AuthCtx) {
  const wait = await hitShared(`totp-user:${ctx.user.id}`, LIMITS.twoFactor);
  if (wait !== null) throw new AppError(429, `Повторите через ${wait} с`, "rate_limited");
}

async function confirmFactor(ctx: AuthCtx, code: string, purpose: "login" | "stepup") {
  await factorAttempt(ctx);
  const proofAt = new Date();
  const user = await db.user.findUniqueOrThrow({ where: { id: ctx.user.id } });
  const strict = factorRequired(user.role);
  const step = user.totpEnabled && user.totpSecret ? matchingTotpStep(decrypt(user.totpSecret), code, proofAt.getTime()) : null;
  if (step === null) {
    await audit(ctx, purpose === "login" ? "auth.2fa_failed" : "auth.step_up_failed", "session", ctx.sessionId);
    throw new AppError(purpose === "login" ? 401 : 400, "Неверный код", "invalid_factor");
  }
  await db.$transaction(async (tx) => {
    if (strict) {
      const used = await tx.user.updateMany({
        where: { id: user.id, isActive: true, totpEnabled: true, totpSecret: user.totpSecret, OR: [{ lastTotpStep: null }, { lastTotpStep: { lt: step } }] },
        data: { lastTotpStep: step },
      });
      if (!used.count) throw badRequest("Этот код уже использован. Дождитесь следующего кода в приложении.");
    }
    const session = await tx.session.updateMany({
      where: { id: ctx.sessionId, userId: user.id, viaPin: false, revokedAt: null, expiresAt: { gt: proofAt } },
      data: purpose === "login" ? { twoFactorPending: false, secondFactorAt: proofAt, stepUpAt: null } : { stepUpAt: proofAt },
    });
    if (!session.count) throw unauthorized();
    await tx.auditLog.create({ data: { userId: user.id, ip: ctx.ip, action: purpose === "login" ? "auth.2fa_passed" : "auth.step_up", entityType: "session", entityId: ctx.sessionId } });
  });
  return { ok: true };
}

export async function verifySecondFactor(ctx: AuthCtx, code: string) {
  if (!ctx.twoFactorPending) return { ok: true };
  if (ctx.twoFactorSetupRequired || ctx.viaPin) throw forbidden("Сначала настройте второй фактор");
  return confirmFactor(ctx, code, "login");
}

export async function stepUp(ctx: AuthCtx, code: string) {
  if (ctx.viaPin || ctx.twoFactorPending || !ctx.user.totpEnabled) throw forbidden("Войдите с двухфакторной защитой");
  return confirmFactor(ctx, code, "stepup");
}

export async function logout(ctx: AuthCtx | null) {
  if (!ctx) return;
  await db.session.update({ where: { id: ctx.sessionId }, data: { revokedAt: new Date() } });
  await audit(ctx, "auth.logout", "session", ctx.sessionId);
}

export async function me(ctx: AuthCtx) {
  return {
    user: ctx.user,
    permissions: [...ctx.permissions],
    legalEntityIds: ctx.legalEntityIds,
    twoFactorRecommended: PRIVILEGED_ROLES.includes(ctx.user.role as RoleCode) && !ctx.user.totpEnabled,
  };
}

export async function setup2fa(ctx: AuthCtx, password: string) {
  if (ctx.viaPin) throw forbidden("Войдите по паролю для настройки 2FA");
  const user = await db.user.findUniqueOrThrow({ where: { id: ctx.user.id } });
  if (user.totpEnabled) throw badRequest("Двухфакторная защита уже включена");
  await factorAttempt(ctx);
  if (!(await verifyPassword(password, user.passwordHash))) throw unauthorized("Неверный пароль");
  const secret = generateTotpSecret();
  await db.user.update({ where: { id: user.id, totpEnabled: false, updatedAt: user.updatedAt }, data: { totpSecret: encrypt(secret), lastTotpStep: null } });
  await audit(ctx, "auth.2fa_setup", "user", ctx.user.id);
  return { secret, otpauthUri: otpauthUri(secret, ctx.user.email) };
}

export async function enable2fa(ctx: AuthCtx, code: string) {
  if (ctx.viaPin) throw forbidden("Войдите по паролю для настройки 2FA");
  const user = await db.user.findUniqueOrThrow({ where: { id: ctx.user.id } });
  if (user.totpEnabled || !user.totpSecret) throw badRequest("Нет незавершённой настройки 2FA");
  await factorAttempt(ctx);
  const now = new Date();
  const step = matchingTotpStep(decrypt(user.totpSecret), code, now.getTime());
  if (step === null) throw badRequest("Неверный код");
  await db.$transaction([
    db.user.update({ where: { id: user.id, totpEnabled: false, updatedAt: user.updatedAt }, data: { totpEnabled: true, lastTotpStep: factorRequired(user.role) ? step : null } }),
    db.session.update({ where: { id: ctx.sessionId, userId: user.id, revokedAt: null }, data: { twoFactorPending: false, secondFactorAt: now, stepUpAt: null } }),
    db.backupCode.deleteMany({ where: { userId: user.id } }),
    db.session.updateMany({ where: { userId: user.id, id: { not: ctx.sessionId }, revokedAt: null }, data: { revokedAt: new Date() } }),
  ]);
  await audit(ctx, "auth.2fa_enabled", "user", user.id);
  return { ok: true };
}

export async function disable2fa(ctx: AuthCtx, password: string, code: string) {
  if (ctx.viaPin || factorRequired(ctx.user.role)) throw forbidden("Для этой роли двухфакторную защиту нельзя отключить");
  const user = await db.user.findUniqueOrThrow({ where: { id: ctx.user.id } });
  if (!(await verifyPassword(password, user.passwordHash))) throw badRequest("Неверный пароль");
  if (!user.totpSecret || !verifyTotp(decrypt(user.totpSecret), code)) throw badRequest("Неверный код");
  await db.$transaction([
    db.user.update({ where: { id: user.id, totpEnabled: true, updatedAt: user.updatedAt }, data: { totpEnabled: false, totpSecret: null, lastTotpStep: null } }),
    db.backupCode.deleteMany({ where: { userId: user.id } }),
    db.session.updateMany({ where: { userId: user.id, id: { not: ctx.sessionId }, revokedAt: null }, data: { revokedAt: new Date() } }),
  ]);
  await audit(ctx, "auth.2fa_disabled", "user", user.id);
  return { ok: true };
}

export async function changePassword(ctx: AuthCtx, current: string, next: string) {
  assertFreshFactor(ctx);
  const user = await db.user.findUniqueOrThrow({ where: { id: ctx.user.id } });
  if (!(await verifyPassword(current, user.passwordHash))) throw badRequest("Текущий пароль неверен");
  const problem = passwordProblems(next);
  if (problem) throw badRequest(problem);
  await db.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(next), mustChangePassword: false } });
  if (factorRequired(ctx.user.role)) await db.session.update({ where: { id: ctx.sessionId }, data: { stepUpAt: null } });
  // Завершаем все остальные сессии пользователя.
  await db.session.updateMany({ where: { userId: user.id, id: { not: ctx.sessionId }, revokedAt: null }, data: { revokedAt: new Date() } });
  await audit(ctx, "auth.password_changed", "user", user.id, { summary: "Пароль изменён, другие сессии завершены" });
  return { ok: true };
}

export async function listSessions(ctx: AuthCtx) {
  const sessions = await db.session.findMany({
    where: { userId: ctx.user.id, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { lastSeenAt: "desc" },
    select: { id: true, createdAt: true, lastSeenAt: true, ip: true, userAgent: true, expiresAt: true },
  });
  return sessions.map((s) => ({ ...s, current: s.id === ctx.sessionId }));
}

export async function revokeSession(ctx: AuthCtx, id: string) {
  const s = await db.session.findFirst({ where: { id, userId: ctx.user.id } });
  if (!s) throw badRequest("Сессия не найдена");
  await db.session.update({ where: { id }, data: { revokedAt: new Date() } });
  await audit(ctx, "auth.session_revoked", "session", id);
  return { ok: true };
}
