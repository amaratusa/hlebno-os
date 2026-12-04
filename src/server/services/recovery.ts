import { assertUserDelegation } from "../auth/delegation";
import { db } from "../db";
import { audit } from "../audit";
import { assertPerm, type AuthCtx } from "../auth/context";
import { hashToken, randomToken } from "../auth/crypto";
import { hashPassword, passwordProblems, verifyPassword } from "../auth/password";
import { badRequest, forbidden, notFound, unauthorized } from "../errors";
import { appUrl, sendMail, smtpConfigured } from "../mailer";
import { assertFreshFactor } from "../auth/privileged-policy";
import { factorAttempt } from "./auth";
import { randomBytes } from "node:crypto";

const RESET_TTL_MS = 60 * 60 * 1000;

async function issueToken(userId: string, createdById: string | null) {
  const token = randomToken(32);
  // Новые ссылки отменяют прежние неиспользованные.
  await db.passwordResetToken.updateMany({ where: { userId, usedAt: null }, data: { usedAt: new Date() } });
  await db.passwordResetToken.create({ data: { userId, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + RESET_TTL_MS), createdById } });
  return `${appUrl()}/reset-password?token=${token}`;
}

/**
 * Восстановление пароля по email. Ответ одинаковый для существующих и несуществующих адресов.
 * Без SMTP письмо не отправляется — пользователь обращается к администратору.
 */
export async function forgotPassword(email: string, ip: string | null) {
  const smtp = smtpConfigured();
  const user = await db.user.findUnique({ where: { email } });
  if (user && user.isActive && smtp) {
    const link = await issueToken(user.id, null);
    try {
      await sendMail(
        user.email,
        "ХЛЕБНО OS — восстановление пароля",
        `Здравствуйте, ${user.name}!\n\nДля установки нового пароля перейдите по ссылке (действует 1 час):\n${link}\n\nЕсли вы не запрашивали восстановление, просто проигнорируйте письмо.`,
      );
    } catch (e) {
      console.error("[mail] не удалось отправить письмо", e);
    }
    await audit({ user: { id: user.id } as AuthCtx["user"], ip }, "auth.reset_requested", "user", user.id, { summary: "Запрошено восстановление пароля" });
  }
  return { ok: true, emailEnabled: smtp };
}

export async function resetPassword(token: string, newPassword: string, ip: string | null) {
  const rec = await db.passwordResetToken.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: true } });
  if (!rec || rec.usedAt || rec.expiresAt.getTime() < Date.now() || !rec.user.isActive) throw badRequest("Ссылка недействительна или устарела — запросите новую");
  const problem = passwordProblems(newPassword);
  if (problem) throw badRequest(problem, { fieldErrors: { newPassword: [problem] } });
  const used = await db.passwordResetToken.updateMany({ where: { id: rec.id, usedAt: null }, data: { usedAt: new Date() } });
  if (!used.count) throw badRequest("Ссылка уже использована");
  await db.user.update({ where: { id: rec.userId }, data: { passwordHash: await hashPassword(newPassword), failedLogins: 0, lockedUntil: null, mustChangePassword: false } });
  await db.session.updateMany({ where: { userId: rec.userId, revokedAt: null }, data: { revokedAt: new Date() } });
  await audit({ user: { id: rec.userId } as AuthCtx["user"], ip }, "auth.password_reset", "user", rec.userId, { summary: "Пароль восстановлен по ссылке, все сессии завершены" });
  return { ok: true };
}

async function targetUser(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "users.manage");
  const u = await db.user.findUnique({ where: { id }, include: { permissions: true, memberships: true } });
  if (!u) throw notFound("Пользователь не найден");
  assertUserDelegation(ctx, u);
  return u;
}

/** Резервный путь без почты: администратор получает одноразовую ссылку и передаёт её лично. */
export async function adminResetLink(ctx: AuthCtx, id: string) {
  assertFreshFactor(ctx);
  const u = await targetUser(ctx, id);
  if (u.id === ctx.user.id) throw badRequest("Для своей учётной записи используйте смену пароля в профиле");
  if (!smtpConfigured() && ctx.user.role !== "OWNER") throw forbidden("Без почты ссылку восстановления выдаёт только собственник");
  const link = await issueToken(u.id, ctx.user.id);
  let emailed = false;
  if (smtpConfigured()) {
    try {
      await sendMail(u.email, "ХЛЕБНО OS — установка пароля", `Администратор создал для вас ссылку на установку пароля (действует 1 час):\n${link}`);
      emailed = true;
    } catch (e) {
      console.error("[mail]", e);
    }
  }
  await audit(ctx, "user.reset_link", "user", u.id, { summary: `Ссылка на сброс пароля для ${u.email}${emailed ? " отправлена на почту" : ""}` });
  if (!emailed && smtpConfigured()) {
    await db.passwordResetToken.updateMany({ where: { userId: u.id, createdById: ctx.user.id, usedAt: null }, data: { usedAt: new Date() } });
    throw badRequest("Не удалось отправить ссылку. Проверьте почту и повторите");
  }
  return { link: emailed ? null : link, emailed, expiresInMinutes: 60 };
}

/** Сброс 2FA администратором (потерян телефон и резервные коды). */
export async function adminReset2fa(ctx: AuthCtx, id: string) {
  assertFreshFactor(ctx);
  const u = await targetUser(ctx, id);
  if (u.id === ctx.user.id) throw badRequest("Свою 2FA отключайте в профиле");
  await db.$transaction([
    db.user.update({ where: { id }, data: { totpEnabled: false, totpSecret: null, lastTotpStep: null } }),
    db.backupCode.deleteMany({ where: { userId: id } }),
    db.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } }),
  ]);
  await audit(ctx, "user.2fa_reset", "user", id, { summary: `2FA сброшена администратором для ${u.email}, сессии завершены` });
  return { ok: true };
}

// ── Резервные коды 2FA ──
function newCode() {
  const raw = randomBytes(6).toString("base64url").replace(/[-_]/g, "").toLowerCase().padEnd(8, "x").slice(0, 8);
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}
const normCode = (c: string) => c.trim().toLowerCase().replace(/[^a-z0-9]/g, "");

export async function generateBackupCodes(ctx: AuthCtx, password: string) {
  assertFreshFactor(ctx);
  const user = await db.user.findUniqueOrThrow({ where: { id: ctx.user.id } });
  if (!user.totpEnabled) throw badRequest("Сначала включите двухфакторную аутентификацию");
  if (!(await verifyPassword(password, user.passwordHash))) throw badRequest("Неверный пароль", { fieldErrors: { password: ["Неверный пароль"] } });
  const codes = Array.from({ length: 10 }, newCode);
  await db.$transaction([
    db.backupCode.deleteMany({ where: { userId: user.id } }),
    db.backupCode.createMany({ data: codes.map((c) => ({ userId: user.id, codeHash: hashToken("backup:" + normCode(c)) })) }),
  ]);
  await audit(ctx, "auth.backup_codes", "user", user.id, { summary: "Созданы новые резервные коды 2FA" });
  return { codes };
}

export async function backupCodesLeft(ctx: AuthCtx) {
  return { left: await db.backupCode.count({ where: { userId: ctx.user.id, usedAt: null } }) };
}

export async function verifyBackupCode(ctx: AuthCtx, code: string) {
  if (!ctx.twoFactorPending) return { ok: true };
  if (ctx.twoFactorSetupRequired || ctx.viaPin) throw forbidden("Сначала настройте второй фактор");
  await factorAttempt(ctx);
  const hash = hashToken("backup:" + normCode(code));
  const now = new Date();
  const consumed = await db.$transaction(async (tx) => {
    const used = await tx.backupCode.updateMany({ where: { userId: ctx.user.id, codeHash: hash, usedAt: null }, data: { usedAt: now } });
    if (!used.count) return false;
    const updated = await tx.session.updateMany({
      where: { id: ctx.sessionId, userId: ctx.user.id, revokedAt: null, expiresAt: { gt: now }, viaPin: false },
      data: { twoFactorPending: false, secondFactorAt: now, stepUpAt: null },
    });
    if (!updated.count) throw unauthorized();
    return true;
  });
  if (!consumed) {
    await audit(ctx, "auth.backup_failed", "session", ctx.sessionId);
    throw unauthorized("Неверный или уже использованный резервный код");
  }
  const left = await db.backupCode.count({ where: { userId: ctx.user.id, usedAt: null } });
  await audit(ctx, "auth.backup_used", "session", ctx.sessionId, { summary: `Вход по резервному коду, осталось ${left}` });
  return { ok: true, left };
}
