import { db } from "../db";
import { audit } from "../audit";
import { assertAnyPerm, assertEntity, type AuthCtx } from "../auth/context";
import { badRequest, notFound } from "../errors";
import { serialize } from "./common";
import { parseDateOnly } from "@/lib/dates";
import { formatDate } from "@/lib/dates";
import { POS_FIN_SOURCE, cashOpHash, dayRevenueKey, netRevenueSplit, revenueHash, shiftBusinessDate, splitFromTotals, type PosFinanceModeCode } from "@/lib/calc/pos-finance";
import { shiftTotals } from "@/lib/pos/calc";
import type { posFinanceSettingsSchema } from "@/lib/schemas-ops";
import type { Prisma } from "@/generated/prisma/client";
import type { z } from "zod";

const SHIFT_INCLUDE = { receipts: true, cashOps: true } as const;
type ShiftRow = Prisma.PosShiftGetPayload<{ include: typeof SHIFT_INCLUDE }>;

function totalsOf(s: ShiftRow) {
  return shiftTotals(
    Number(s.openingCashKop),
    s.receipts.map((r) => ({ type: r.type, status: r.status, totalKop: Number(r.totalKop), cashKop: Number(r.cashKop), cardKop: Number(r.cardKop), discountKop: Number(r.discountKop), payKind: r.payKind, prepaidOffsetKop: Number(r.prepaidOffsetKop) })),
    s.cashOps.filter((o) => o.fiscalStatus !== "FAILED").map((o) => ({ type: o.type, amountKop: Number(o.amountKop) })),
  );
}

async function ensureRevenueCategory() {
  return db.financeCategory.upsert({
    where: { name_kind: { name: "Выручка кассы", kind: "INCOME" } },
    update: {},
    create: { name: "Выручка кассы", kind: "INCOME", group: "REVENUE", isSystem: true },
  });
}

async function accountOf(id: string, legalEntityId: string) {
  const a = await db.account.findUnique({ where: { id } });
  if (!a || a.legalEntityId !== legalEntityId) throw badRequest("Счёт не найден или принадлежит другому юрлицу");
  if (a.isArchived) throw badRequest(`Счёт «${a.name}» в архиве`);
  return a;
}

export async function getPosFinanceSettings(ctx: AuthCtx, outletId?: string) {
  assertAnyPerm(ctx, "finance.view", "finance.edit", "settings.manage");
  const where: Prisma.PosFinanceSettingsWhereInput = { legalEntityId: { in: ctx.legalEntityIds } };
  if (outletId) {
    const o = await db.outlet.findUnique({ where: { id: outletId } });
    if (!o) throw notFound("Точка не найдена");
    assertEntity(ctx, o.legalEntityId);
    where.outletId = outletId;
  }
  const rows = await db.posFinanceSettings.findMany({
    where,
    include: {
      outlet: { select: { id: true, name: true } },
      cashAccount: { select: { id: true, name: true, type: true } },
      cardAccount: { select: { id: true, name: true, type: true } },
      safeAccount: { select: { id: true, name: true, type: true } },
    },
    orderBy: { createdAt: "asc" },
  });
  return serialize(rows);
}

export async function upsertPosFinanceSettings(ctx: AuthCtx, input: z.infer<typeof posFinanceSettingsSchema>) {
  assertAnyPerm(ctx, "finance.edit", "settings.manage");
  const o = await db.outlet.findUnique({ where: { id: input.outletId } });
  if (!o) throw notFound("Точка не найдена");
  assertEntity(ctx, o.legalEntityId);
  await accountOf(input.cashAccountId, o.legalEntityId);
  await accountOf(input.cardAccountId, o.legalEntityId);
  if (input.safeAccountId) await accountOf(input.safeAccountId, o.legalEntityId);
  const row = await db.posFinanceSettings.upsert({
    where: { outletId: o.id },
    create: {
      legalEntityId: o.legalEntityId,
      outletId: o.id,
      mode: input.mode,
      cashAccountId: input.cashAccountId,
      cardAccountId: input.cardAccountId,
      safeAccountId: input.safeAccountId ?? null,
      enabled: input.enabled,
    },
    update: {
      mode: input.mode,
      cashAccountId: input.cashAccountId,
      cardAccountId: input.cardAccountId,
      safeAccountId: input.safeAccountId ?? null,
      enabled: input.enabled,
    },
    include: { outlet: { select: { id: true, name: true } } },
  });
  await audit(ctx, "pos.finance.settings", "posFinanceSettings", row.id, { summary: `${o.name}: выручка кассы ${input.mode === "SHIFT" ? "по сменам" : "по дням"}` });
  return serialize(row);
}

type TxClient = Prisma.TransactionClient;

async function upsertIncome(
  tx: TxClient,
  params: {
    legalEntityId: string;
    outletId: string;
    accountId: string;
    categoryId: string;
    amountKop: number;
    date: Date;
    description: string;
    importHash: string;
    source: string;
    sourceId: string;
    userId?: string | null;
  },
) {
  const existing = await tx.transaction.findFirst({ where: { importHash: params.importHash } });
  if (params.amountKop === 0) {
    if (existing && existing.status !== "CANCELLED") {
      await tx.transaction.update({ where: { id: existing.id }, data: { status: "CANCELLED", amountKop: BigInt(0) } });
    }
    return existing ? { id: existing.id, skipped: true } : { id: null, skipped: true };
  }
  const refund = params.amountKop < 0;
  const categoryId = refund ? (await tx.financeCategory.upsert({
    where: { name_kind: { name: "Возвраты кассы", kind: "EXPENSE" } }, update: {},
    create: { name: "Возвраты кассы", kind: "EXPENSE", group: "REVENUE", isSystem: true },
  })).id : params.categoryId;
  const data = {
    legalEntityId: params.legalEntityId,
    accountId: params.accountId,
    outletId: params.outletId,
    categoryId,
    kind: refund ? "EXPENSE" as const : "INCOME" as const,
    status: "COMPLETED" as const,
    amountKop: BigInt(Math.abs(params.amountKop)),
    date: params.date,
    description: refund ? params.description.replace("Выручка кассы", "Возвраты кассы") : params.description,
    importHash: params.importHash,
    source: params.source,
    sourceId: params.sourceId,
    nonCash: false,
    createdById: params.userId ?? undefined,
  };
  if (existing) {
    const after = await tx.transaction.update({ where: { id: existing.id }, data });
    return { id: after.id, skipped: false };
  }
  const created = await tx.transaction.create({ data });
  return { id: created.id, skipped: false };
}

async function upsertCashTransfer(
  tx: TxClient,
  params: {
    legalEntityId: string;
    outletId: string;
    fromId: string;
    toId: string;
    amountKop: number;
    date: Date;
    description: string;
    importHash: string;
    sourceId: string;
    userId?: string | null;
  },
) {
  if (params.amountKop <= 0) return { id: null, skipped: true };
  const existing = await tx.transaction.findFirst({ where: { importHash: params.importHash } });
  const data = {
    legalEntityId: params.legalEntityId,
    accountId: params.fromId,
    toAccountId: params.toId,
    outletId: params.outletId,
    categoryId: null,
    kind: "TRANSFER" as const,
    status: "COMPLETED" as const,
    amountKop: BigInt(params.amountKop),
    date: params.date,
    description: params.description,
    importHash: params.importHash,
    source: POS_FIN_SOURCE.CASH,
    sourceId: params.sourceId,
    nonCash: false,
    createdById: params.userId ?? undefined,
  };
  if (existing) {
    if (existing.status === "CANCELLED") await tx.transaction.update({ where: { id: existing.id }, data });
    return { id: existing.id, skipped: existing.status !== "CANCELLED" };
  }
  const created = await tx.transaction.create({ data });
  return { id: created.id, skipped: false };
}

async function cancelHashes(tx: TxClient, hashes: string[]) {
  if (!hashes.length) return 0;
  const res = await tx.transaction.updateMany({ where: { importHash: { in: hashes }, status: { not: "CANCELLED" } }, data: { status: "CANCELLED" } });
  return res.count;
}

async function postCashOps(tx: TxClient, s: ShiftRow, settings: { cashAccountId: string; safeAccountId: string | null }, userId?: string | null) {
  const created: string[] = [];
  const skipped: string[] = [];
  if (!settings.safeAccountId) {
    if (s.cashOps.some((o) => o.fiscalStatus !== "FAILED" && o.amountKop > 0)) skipped.push("нет счёта сейфа для внесений и изъятий");
    return { created, skipped };
  }
  const date = parseDateOnly(s.closedAt ? shiftBusinessDate(s.closedAt) : shiftBusinessDate(s.openedAt));
  for (const op of s.cashOps) {
    if (op.fiscalStatus === "FAILED") continue;
    const hash = cashOpHash(op.id);
    const isIn = op.type === "CASH_IN";
    const res = await upsertCashTransfer(tx, {
      legalEntityId: s.legalEntityId,
      outletId: s.outletId,
      fromId: isIn ? settings.safeAccountId : settings.cashAccountId,
      toId: isIn ? settings.cashAccountId : settings.safeAccountId,
      amountKop: Number(op.amountKop),
      date,
      description: `${isIn ? "Внесение в кассу" : "Изъятие из кассы"}, смена №${s.number}${op.reason ? `: ${op.reason}` : ""}`,
      importHash: hash,
      sourceId: op.id,
      userId,
    });
    if (res.id && !res.skipped) created.push(res.id);
  }
  return { created, skipped };
}

async function settingsFor(outletId: string) {
  return db.posFinanceSettings.findUnique({ where: { outletId } });
}

/**
 * Проводка закрытой смены (или пересчёт дня) в финансы. Идемпотентна.
 * Если настройки точки не заданы или выключены — ничего не делает.
 */
export async function postClosedShiftFinance(shiftId: string, userId?: string | null): Promise<{ ok: true; posted: number; skipped: string[]; mode?: PosFinanceModeCode } | { ok: false; skipped: string[] }> {
  const s = await db.posShift.findUnique({ where: { id: shiftId }, include: SHIFT_INCLUDE });
  if (!s) return { ok: false, skipped: ["смена не найдена"] };
  if (s.status !== "CLOSED") return { ok: false, skipped: ["смена ещё открыта"] };
  const settings = await settingsFor(s.outletId);
  if (!settings || !settings.enabled) return { ok: false, skipped: ["не настроен перенос выручки кассы в финансы"] };
  const category = await ensureRevenueCategory();
  const posted = await db.$transaction(async (tx) => {
    const notes: string[] = [];
    let count = 0;
    if (settings.mode === "SHIFT") {
      const split = splitFromTotals(totalsOf(s));
      const date = parseDateOnly(s.closedAt ? shiftBusinessDate(s.closedAt) : shiftBusinessDate(s.openedAt));
      const cash = await upsertIncome(tx, {
        legalEntityId: s.legalEntityId, outletId: s.outletId, accountId: settings.cashAccountId, categoryId: category.id,
        amountKop: split.cashKop, date, description: `Выручка кассы, смена №${s.number}, наличные`,
        importHash: revenueHash("SHIFT", s.id, "cash"), source: POS_FIN_SOURCE.SHIFT, sourceId: s.id, userId,
      });
      const card = await upsertIncome(tx, {
        legalEntityId: s.legalEntityId, outletId: s.outletId, accountId: settings.cardAccountId, categoryId: category.id,
        amountKop: split.cardKop, date, description: `Выручка кассы, смена №${s.number}, безналичные: карта и СБП (эквайринг)`,
        importHash: revenueHash("SHIFT", s.id, "card"), source: POS_FIN_SOURCE.SHIFT, sourceId: s.id, userId,
      });
      if (cash.id && !cash.skipped) count++;
      if (card.id && !card.skipped) count++;
    } else {
      count += await postDayRevenue(tx, s.outletId, s.closedAt ? shiftBusinessDate(s.closedAt) : shiftBusinessDate(s.openedAt), settings, category.id, userId);
    }
    const cash = await postCashOps(tx, s, settings, userId);
    count += cash.created.length;
    notes.push(...cash.skipped);
    return { count, notes };
  });
  return { ok: true, posted: posted.count, skipped: posted.notes, mode: settings.mode };
}

async function postDayRevenue(tx: TxClient, outletId: string, date: string, settings: { cashAccountId: string; cardAccountId: string; legalEntityId?: string }, categoryId: string, userId?: string | null) {
  const start = new Date(`${date}T00:00:00+03:00`);
  const next = new Date(start.getTime() + 24 * 3600 * 1000);
  const window = { gte: start, lt: next };
  const shifts = await tx.posShift.findMany({
    where: { outletId, status: "CLOSED", OR: [{ closedAt: window }, { closedAt: null, openedAt: window }] },
    include: SHIFT_INCLUDE,
  });
  const split = shifts.reduce((a, s) => {
    const p = splitFromTotals(totalsOf(s));
    return { cashKop: a.cashKop + p.cashKop, cardKop: a.cardKop + p.cardKop, netKop: a.netKop + p.netKop };
  }, { cashKop: 0, cardKop: 0, netKop: 0 });
  const legalEntityId = settings.legalEntityId ?? shifts[0]?.legalEntityId;
  if (!legalEntityId) return 0;
  const key = dayRevenueKey(outletId, date);
  const when = parseDateOnly(date);
  const numbers = shifts.map((s) => `№${s.number}`).join(", ") || "без смен";
  const cash = await upsertIncome(tx, {
    legalEntityId, outletId, accountId: settings.cashAccountId, categoryId,
    amountKop: split.cashKop, date: when,
    description: `Выручка кассы за ${formatDate(date)}, наличные (смены ${numbers})`,
    importHash: revenueHash("DAY", key, "cash"), source: POS_FIN_SOURCE.DAY, sourceId: key, userId,
  });
  const card = await upsertIncome(tx, {
    legalEntityId, outletId, accountId: settings.cardAccountId, categoryId,
    amountKop: split.cardKop, date: when,
    description: `Выручка кассы за ${formatDate(date)}, безналичные (смены ${numbers})`,
    importHash: revenueHash("DAY", key, "card"), source: POS_FIN_SOURCE.DAY, sourceId: key, userId,
  });
  let n = 0;
  if (cash.id && !cash.skipped) n++;
  if (card.id && !card.skipped) n++;
  return n;
}

/**
 * Перепроводит все закрытые смены точки (или всех точек юрлиц) по текущим настройкам.
 * При смене режима отменяет проводки другого режима, чтобы не было двойного учёта.
 */
export async function backfillPosFinance(ctx: AuthCtx, outletId?: string) {
  assertAnyPerm(ctx, "finance.edit", "settings.manage");
  const settingsWhere: Prisma.PosFinanceSettingsWhereInput = { legalEntityId: { in: ctx.legalEntityIds }, enabled: true };
  if (outletId) {
    const o = await db.outlet.findUnique({ where: { id: outletId } });
    if (!o) throw notFound("Точка не найдена");
    assertEntity(ctx, o.legalEntityId);
    settingsWhere.outletId = outletId;
  }
  const allSettings = await db.posFinanceSettings.findMany({ where: settingsWhere });
  if (!allSettings.length) throw badRequest("Сначала укажите счета для выручки кассы");
  await ensureRevenueCategory();
  const summary: { outletId: string; posted: number; cancelled: number; shifts: number; mode: PosFinanceModeCode }[] = [];
  for (const st of allSettings) {
    const shifts = await db.posShift.findMany({ where: { outletId: st.outletId, status: "CLOSED" }, include: SHIFT_INCLUDE, orderBy: { number: "asc" } });
    let cancelled = 0;
    // Отменяем проводки другого режима по этой точке.
    const otherSource = st.mode === "SHIFT" ? POS_FIN_SOURCE.DAY : POS_FIN_SOURCE.SHIFT;
    cancelled += (await db.transaction.updateMany({
      where: { outletId: st.outletId, source: otherSource, status: { not: "CANCELLED" } },
      data: { status: "CANCELLED" },
    })).count;
    let posted = 0;
    for (const s of shifts) {
      const r = await postClosedShiftFinance(s.id, ctx.user.id);
      if (r.ok) posted += r.posted;
    }
    summary.push({ outletId: st.outletId, posted, cancelled, shifts: shifts.length, mode: st.mode });
  }
  await audit(ctx, "pos.finance.backfill", "transaction", ctx.user.id, { summary: `Перенос выручки кассы: ${summary.reduce((a, s) => a + s.posted, 0)} проводок`, after: summary });
  return { ok: true, summary };
}

export async function posFinanceStatus(ctx: AuthCtx) {
  assertAnyPerm(ctx, "finance.view", "finance.edit", "settings.manage");
  const outlets = await db.outlet.findMany({ where: { legalEntityId: { in: ctx.legalEntityIds } }, orderBy: { name: "asc" }, select: { id: true, name: true, legalEntityId: true } });
  const settings = await getPosFinanceSettings(ctx);
  const accounts = await db.account.findMany({
    where: { legalEntityId: { in: ctx.legalEntityIds }, isArchived: false },
    orderBy: { name: "asc" },
    select: { id: true, name: true, type: true, legalEntityId: true, outletId: true },
  });
  const closed = await db.posShift.groupBy({
    by: ["outletId"],
    where: { legalEntityId: { in: ctx.legalEntityIds }, status: "CLOSED" },
    _count: true,
  });
  const posted = await db.transaction.groupBy({
    by: ["outletId", "source"],
    where: { legalEntityId: { in: ctx.legalEntityIds }, source: { in: [POS_FIN_SOURCE.SHIFT, POS_FIN_SOURCE.DAY] }, status: "COMPLETED" },
    _count: true,
    _sum: { amountKop: true },
  });
  return {
    outlets: serialize(outlets),
    settings,
    accounts: serialize(accounts),
    closedShifts: Object.fromEntries(closed.map((c) => [c.outletId, c._count])),
    posted: posted.map((p) => ({ outletId: p.outletId, source: p.source, count: p._count, amountKop: Number(p._sum.amountKop ?? 0) })),
  };
}

void netRevenueSplit;
void cancelHashes;
