import { assignedOutlet, assertOutlet } from "../auth/outlet-scope";
import { randomBytes } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { PAIR_TTL_MS, CODE_ALPHABET, idleMsg, parseDisplayMsg, normalizePairCode, type DisplayMsg } from "@/lib/pos/display";
import { db } from "../db";
import { assertPerm, type AuthCtx } from "../auth/context";
import { badRequest, notFound } from "../errors";

const keyRe = /^[\w-]{8,64}$/;

function newCode(len = 6) {
  const bytes = randomBytes(len);
  return [...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]!).join("");
}

function newToken() {
  return randomBytes(18).toString("base64url");
}

async function unique(field: "pairCode" | "pairToken", make: () => string) {
  for (let i = 0; i < 8; i++) {
    const v = make();
    const found = field === "pairCode"
      ? await db.posDisplay.findUnique({ where: { pairCode: v }, select: { id: true } })
      : await db.posDisplay.findUnique({ where: { pairToken: v }, select: { id: true } });
    if (!found) return v;
  }
  throw badRequest("Не удалось выдать код экрана, попробуйте ещё раз");
}

async function outletFor(ctx: AuthCtx, outletId: string) {
  assertPerm(ctx, "pos.use");
  const outlet = await db.outlet.findUnique({ where: { id: outletId } });
  if (!outlet) throw notFound("Точка не найдена");
  await assertOutlet(ctx, outlet.id, outlet.legalEntityId);
  return outlet;
}

type Row = Awaited<ReturnType<typeof db.posDisplay.findFirstOrThrow>> & { outlet?: { name: string } };

function unwrap(raw: unknown): { msg: DisplayMsg | null; at: number } {
  if (raw && typeof raw === "object" && (raw as { v?: number }).v === 1 && "msg" in raw) {
    const o = raw as { msg: unknown; at?: number };
    return { msg: parseDisplayMsg(o.msg), at: typeof o.at === "number" ? o.at : 0 };
  }
  return { msg: parseDisplayMsg(raw), at: 0 };
}

function dto(row: Row, opts: { includePair?: boolean } = {}) {
  const state = unwrap(row.state).msg ?? idleMsg(row.outlet?.name ?? null);
  const base = { outletId: row.outletId, outlet: row.outlet?.name ?? null, terminalKey: row.terminalKey, state, updatedAt: row.updatedAt.toISOString(), expiresAt: row.pairExpiresAt.toISOString() };
  if (!opts.includePair) return base;
  const live = row.pairExpiresAt > new Date();
  return { ...base, code: live ? row.pairCode : null, token: live ? row.pairToken : null, url: live ? `/pos/d/${row.pairToken}` : null };
}

async function issuePair() {
  return {
    pairCode: await unique("pairCode", () => newCode()),
    pairToken: await unique("pairToken", newToken),
    pairExpiresAt: new Date(Date.now() + PAIR_TTL_MS),
  };
}

/** Создать или продлить сессию экрана покупателя для этого терминала и точки. */
export async function ensurePosDisplay(ctx: AuthCtx, outletId: string, terminalKey: string, rotate = false) {
  if (!keyRe.test(terminalKey)) throw badRequest("Некорректный ключ терминала");
  const outlet = await outletFor(ctx, outletId);
  const now = new Date();
  let existing = await db.posDisplay.findUnique({ where: { terminalKey }, include: { outlet: true } });
  if (!existing) {
    const pair = await issuePair();
    try {
      const row = await db.posDisplay.create({
        data: { legalEntityId: outlet.legalEntityId, outletId, terminalKey, ...pair, state: idleMsg(outlet.name) as unknown as Prisma.InputJsonValue, createdById: ctx.user.id },
        include: { outlet: true },
      });
      return dto(row, { includePair: true });
    } catch (e) {
      // Касса при открытии параллельно запрашивает сессию и публикует состояние: оба запроса создавали строку
      // с одним terminalKey, второй падал на уникальности (409, QA11-BUG-4). Проигравший берёт уже созданную
      // сессию и проходит ту же проверку точки, что и для существующей.
      if ((e as { code?: string })?.code !== "P2002") throw e;
      existing = await db.posDisplay.findUnique({ where: { terminalKey }, include: { outlet: true } });
      if (!existing) throw e;
    }
  }
  await assertOutlet(ctx, existing.outletId, existing.legalEntityId);
  const needNew = rotate || existing.pairExpiresAt <= now;
  const row = await db.posDisplay.update({
    where: { id: existing.id },
    data: {
      outletId,
      legalEntityId: outlet.legalEntityId,
      ...(existing.outletId !== outletId ? { state: idleMsg(outlet.name) as unknown as Prisma.InputJsonValue } : {}),
      ...(needNew ? await issuePair() : { pairExpiresAt: new Date(now.getTime() + PAIR_TTL_MS) }),
    },
    include: { outlet: true },
  });
  return dto(row, { includePair: true });
}

/** Касса публикует текущее состояние чека. Поздний ответ не перезаписывает более новое состояние. */
export async function pushPosDisplay(ctx: AuthCtx, outletId: string, terminalKey: string, state: DisplayMsg, at?: number) {
  if (!keyRe.test(terminalKey)) throw badRequest("Некорректный ключ терминала");
  const parsed = parseDisplayMsg(state);
  if (!parsed) throw badRequest("Некорректное состояние экрана");
  await ensurePosDisplay(ctx, outletId, terminalKey, false);
  const current = await db.posDisplay.findUniqueOrThrow({ where: { terminalKey }, include: { outlet: true } });
  const stamp = at ?? Date.now();
  if (stamp < unwrap(current.state).at) return dto(current);
  const packed = { v: 1, at: stamp, msg: parsed } as unknown as Prisma.InputJsonValue;
  const row = await db.posDisplay.update({
    where: { terminalKey },
    data: { state: packed, pairExpiresAt: new Date(Date.now() + PAIR_TTL_MS) },
    include: { outlet: true },
  });
  return dto(row);
}

/** Состояние экрана для вошедшего кассира: этот терминал, иначе последнее по точке или по доступным точкам. */
export async function getPosDisplay(ctx: AuthCtx, outletId?: string | null, terminalKey?: string | null) {
  assertPerm(ctx, "pos.use");
  if (terminalKey && keyRe.test(terminalKey)) {
    const row = await db.posDisplay.findUnique({ where: { terminalKey }, include: { outlet: true } });
    if (row && (!outletId || row.outletId === outletId)) {
      await assertOutlet(ctx, row.outletId, row.legalEntityId);
      return dto(row, { includePair: true });
    }
  }
  if (outletId) {
    const outlet = await outletFor(ctx, outletId);
    const row = await db.posDisplay.findFirst({ where: { outletId: outlet.id }, orderBy: { updatedAt: "desc" }, include: { outlet: true } });
    if (!row) throw notFound("Экран покупателя ещё не связан с этой точкой");
    return dto(row, { includePair: true });
  }
  const point = await assignedOutlet(ctx);
  const row = await db.posDisplay.findFirst({
    where: { legalEntityId: { in: ctx.legalEntityIds }, outletId: point?.id ?? ctx.terminal?.outletId },
    orderBy: { updatedAt: "desc" },
    include: { outlet: true },
  });
  if (!row) throw notFound("Экран покупателя ещё не связан с этой кассой");
  await assertOutlet(ctx, row.outletId, row.legalEntityId);
  return dto(row, { includePair: true });
}

/** Публичное чтение по секрету из ссылки или короткому коду. Только состояние, без тайн. */
export async function viewPosDisplay(token?: string | null, code?: string | null) {
  const now = new Date();
  const row = token
    ? await db.posDisplay.findUnique({ where: { pairToken: token }, include: { outlet: true } })
    : code
      ? await db.posDisplay.findUnique({ where: { pairCode: normalizePairCode(code) }, include: { outlet: true } })
      : null;
  if (!row || row.pairExpiresAt <= now) throw notFound("Ссылка на экран истекла или неверна. Откройте новый код в меню кассы.");
  return { state: unwrap(row.state).msg ?? idleMsg(row.outlet.name), updatedAt: row.updatedAt.toISOString(), outlet: row.outlet.name };
}

/** Обменять короткий код на ссылку экрана (дальше опрос идёт уже по секрету ссылки). */
export async function redeemPosDisplayCode(code: string) {
  const now = new Date();
  const row = await db.posDisplay.findUnique({ where: { pairCode: normalizePairCode(code) }, include: { outlet: true } });
  if (!row || row.pairExpiresAt <= now) throw notFound("Ссылка на экран истекла или неверна. Откройте новый код в меню кассы.");
  return { token: row.pairToken, url: `/pos/d/${row.pairToken}`, outlet: row.outlet.name, state: unwrap(row.state).msg ?? idleMsg(row.outlet.name), updatedAt: row.updatedAt.toISOString() };
}
