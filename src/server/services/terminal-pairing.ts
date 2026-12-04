import { randomInt } from "node:crypto";
import { assertOutlet, assignedOutlet } from "../auth/outlet-scope";
import { db } from "../db";
import { audit } from "../audit";
import { canManageTerminal, type AuthCtx } from "../auth/context";
import { hashToken, randomToken } from "../auth/crypto";
import { AppError, badRequest, forbidden, notFound } from "../errors";
import { hitShared } from "../rate-limit";
import { DEFAULT_IDLE_LOCK_MIN } from "@/lib/pos/terminal";

/**
 * Привязка программы «Хлебно Касса» по одноразовому коду.
 * Руководитель в кабинете выбирает точку и имя, получает 6 цифр (живут PAIRING_TTL_MS, один раз). Программа меняет код на ключ кассы —
 * тот же секрет, что cookie `hos_terminal` у браузерной кассы (в БД только хэш). Дальше вход кассиров по PIN как обычно.
 */
export const PAIRING_TTL_MS = 10 * 60_000;
const MAX_ACTIVE_PER_MANAGER = 5;
/** Подбор кода: на один IP и общий потолок по системе (код не привязан к человеку, поэтому нужен и общий лимит). */
export const PAIR_LIMIT_IP = { limit: 8, windowMs: 5 * 60_000 };
export const PAIR_LIMIT_GLOBAL = { limit: 60, windowMs: 10 * 60_000 };

const codeHash = (code: string) => hashToken(`terminal-pair:${code}`);
const newCode = () => String(randomInt(0, 1_000_000)).padStart(6, "0");

function assertManager(ctx: AuthCtx) {
  if (!canManageTerminal(ctx)) throw forbidden("Кассы подключает только руководитель: владелец, управляющий или администратор");
}

const dto = (p: { id: string; name: string; outletId: string; outlet: { name: string }; expiresAt: Date; createdAt: Date }) =>
  ({ id: p.id, name: p.name, outletId: p.outletId, outletName: p.outlet.name, createdAt: p.createdAt, expiresAt: p.expiresAt });

/** Создать код. Сам код возвращается один раз, потом его не восстановить. */
export async function createPairing(ctx: AuthCtx, input: { outletId: string; name?: string | null }, now = new Date()) {
  assertManager(ctx);
  const outlet = await db.outlet.findUnique({ where: { id: input.outletId } });
  if (!outlet) throw notFound("Точка не найдена");
  await assertOutlet(ctx, outlet.id, outlet.legalEntityId);
  const active = await db.posTerminalPairing.count({ where: { createdById: ctx.user.id, usedAt: null, cancelledAt: null, expiresAt: { gt: now } } });
  if (active >= MAX_ACTIVE_PER_MANAGER) throw badRequest("Слишком много неиспользованных кодов: отмените лишние");
  const count = await db.posTerminal.count({ where: { outletId: outlet.id, revokedAt: null } });
  const name = input.name?.trim() || `Касса ${count + 1} · ${outlet.name}`;
  for (let i = 0; i < 8; i++) {
    const code = newCode();
    try {
      const p = await db.posTerminalPairing.create({
        data: { legalEntityId: outlet.legalEntityId, outletId: outlet.id, name, codeHash: codeHash(code), createdById: ctx.user.id, expiresAt: new Date(now.getTime() + PAIRING_TTL_MS) },
        include: { outlet: { select: { name: true } } },
      });
      await audit(ctx, "pos.terminal.pairing.created", "posTerminalPairing", p.id, { summary: `Код привязки кассы «${name}» (${outlet.name})` });
      return { ...dto(p), code };
    } catch (e) {
      if ((e as { code?: string }).code !== "P2002") throw e; // совпал хэш с живым кодом — берём другой
    }
  }
  throw new AppError(500, "Не удалось выпустить код, повторите");
}

async function ownPairing(ctx: AuthCtx, id: string) {
  assertManager(ctx);
  const p = await db.posTerminalPairing.findUnique({ where: { id }, include: { outlet: { select: { name: true } } } });
  if (!p || p.usedAt || p.cancelledAt) throw notFound("Код не найден или уже использован");
  await assertOutlet(ctx, p.outletId, p.legalEntityId);
  return p;
}

export async function cancelPairing(ctx: AuthCtx, id: string) {
  const p = await ownPairing(ctx, id);
  await db.posTerminalPairing.update({ where: { id }, data: { cancelledAt: new Date() } });
  await audit(ctx, "pos.terminal.pairing.cancelled", "posTerminalPairing", id, { summary: `Код привязки отменён: ${p.name}` });
  return { ok: true };
}

/** Старый код отменяется, выпускается новый для той же точки и названия. */
export async function regeneratePairing(ctx: AuthCtx, id: string) {
  const p = await ownPairing(ctx, id);
  await db.posTerminalPairing.update({ where: { id }, data: { cancelledAt: new Date() } });
  return createPairing(ctx, { outletId: p.outletId, name: p.name });
}

/** Действующие (не использованные, не отменённые, не истёкшие) коды руководителя; самих кодов нет. */
export async function listPairings(ctx: AuthCtx, now = new Date()) {
  assertManager(ctx);
  const point = await assignedOutlet(ctx);
  const rows = await db.posTerminalPairing.findMany({
    where: { legalEntityId: { in: ctx.legalEntityIds }, outletId: point?.id, usedAt: null, cancelledAt: null, expiresAt: { gt: now } },
    include: { outlet: { select: { name: true } } },
    orderBy: { createdAt: "desc" },
  });
  return { pairings: rows.map(dto), ttlSec: PAIRING_TTL_MS / 1000 };
}

/**
 * Обмен кода на ключ кассы (без входа в систему). Любая ошибка кода — одинаковое сообщение.
 * Лимиты: на IP и общий по системе; сверх лимита код даже не проверяется.
 */
export async function exchangePairing(input: { code: string; deviceName?: string | null }, meta: { ip: string | null }, now = new Date()) {
  const nowMs = now.getTime();
  const opts = { requireShared: true };
  const perIp = await hitShared(`terminal-pair-ip:${meta.ip ?? "?"}`, PAIR_LIMIT_IP, nowMs, opts);
  if (perIp !== null) throw new AppError(429, `Слишком много попыток ввода кода. Повторите через ${Math.ceil(perIp / 60)} мин`, "rate_limited");
  const wait = await hitShared("terminal-pair-all", PAIR_LIMIT_GLOBAL, nowMs, opts) ?? 0;
  if (wait > 0) throw new AppError(429, `Слишком много попыток ввода кода. Повторите через ${Math.ceil(wait / 60)} мин`, "rate_limited");
  const bad = () => badRequest("Неверный или просроченный код. Выпустите новый в кабинете: Настройки → Кассы");
  if (!/^\d{6}$/.test(input.code)) throw bad();
  const p = await db.posTerminalPairing.findUnique({ where: { codeHash: codeHash(input.code) } });
  if (!p || p.usedAt || p.cancelledAt || p.expiresAt <= now) throw bad();
  // Атомарно «погасить» код: второй параллельный обмен получит count = 0.
  const claimed = await db.posTerminalPairing.updateMany({ where: { id: p.id, usedAt: null, cancelledAt: null, expiresAt: { gt: now } }, data: { usedAt: now } });
  if (claimed.count !== 1) throw bad();
  const token = randomToken();
  const t = await db.posTerminal.create({
    data: {
      legalEntityId: p.legalEntityId, outletId: p.outletId, tokenHash: hashToken(token), createdById: p.createdById, kind: "DESKTOP",
      name: p.name, idleLockMin: DEFAULT_IDLE_LOCK_MIN,
    },
    include: { outlet: { select: { name: true } } },
  });
  await db.posTerminalPairing.update({ where: { id: p.id }, data: { terminalId: t.id } });
  await audit(p.createdById ? { user: { id: p.createdById } as AuthCtx["user"], ip: meta.ip } : null, "pos.terminal.paired", "posTerminal", t.id, {
    summary: `Программа «Хлебно Касса» привязана: ${t.name}${input.deviceName ? ` (${input.deviceName.slice(0, 60)})` : ""}`,
  });
  return { token, terminal: { id: t.id, name: t.name, outletName: t.outlet.name } };
}
