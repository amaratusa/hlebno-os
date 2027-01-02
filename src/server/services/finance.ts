import { assertFreshFactor } from "../auth/privileged-policy";
import { assignedOutlet, assertOutlet } from "../auth/outlet-scope";
import { db } from "../db";
import { audit } from "../audit";
import { assertAnyPerm, assertEntity, assertPerm, can, type AuthCtx } from "../auth/context";
import { badRequest, forbidden, notFound } from "../errors";
import { asInput, diff, serialize, toDb } from "./common";
import {
  accountBalances, cashFlowByMonth, paymentCalendar, profitAndLoss, receivablesPayables,
  type CategoryGroup, type TxInput,
} from "@/lib/calc/finance";
import { addDays, parseDateOnly, startOfMonth, todayMsk } from "@/lib/dates";
import { toKop } from "@/lib/money";
import { accountSchema, financeCategorySchema, transactionSchema } from "@/lib/schemas";
import type { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";

// ── Счета ──

export async function listAccounts(ctx: AuthCtx) {
  assertAnyPerm(ctx, "finance.view", "finance.request");
  const point = await assignedOutlet(ctx);
  const accounts = await db.account.findMany({ where: { legalEntityId: { in: ctx.legalEntityIds }, ...(point ? { OR: [{ outletId: point.id }, { outletId: null }] } : {}) }, orderBy: { createdAt: "asc" } });
  if (!can(ctx, "finance.view")) {
    // Заявителю видны только названия счетов, без остатков.
    return accounts.map((a) => ({ id: a.id, name: a.name, type: a.type, legalEntityId: a.legalEntityId, isArchived: a.isArchived, balanceKop: null as number | null, openingBalanceKop: null as number | null, openingDate: null as string | null, outletId: a.outletId, bankName: a.bankName, currency: a.currency }));
  }
  const txs = await loadTxInputs(ctx, {});
  const balances = accountBalances(
    accounts.map((a) => ({ id: a.id, name: a.name, openingBalanceKop: toKop(a.openingBalanceKop), openingDate: a.openingDate.toISOString().slice(0, 10) })),
    txs,
    todayMsk(),
  );
  return serialize(accounts).map((a) => ({ ...a, balanceKop: balances.get(a.id) ?? 0 }));
}

export async function createAccount(ctx: AuthCtx, input: z.infer<typeof accountSchema>) {
  assertPerm(ctx, "finance.accounts.manage");
  assertFreshFactor(ctx);
  assertEntity(ctx, input.legalEntityId);
  const a = await db.account.create({ data: toDb(input) });
  await audit(ctx, "account.created", "account", a.id, { summary: a.name, after: a });
  return serialize(a);
}

const ACCOUNT_KEYS = Object.keys(accountSchema.shape);
export async function updateAccount(ctx: AuthCtx, id: string, patch: Record<string, unknown>) {
  assertPerm(ctx, "finance.accounts.manage");
  assertFreshFactor(ctx);
  const before = await db.account.findUnique({ where: { id } });
  if (!before) throw notFound("Счёт не найден");
  assertEntity(ctx, before.legalEntityId);
  const input = accountSchema.parse({ ...asInput(before, ACCOUNT_KEYS), ...patch });
  assertEntity(ctx, input.legalEntityId);
  const after = await db.account.update({ where: { id }, data: toDb(input) });
  await audit(ctx, "account.updated", "account", id, { summary: after.name, ...diff(before, after) });
  return serialize(after);
}

// ── Категории ──

export async function listFinanceCategories(ctx: AuthCtx) {
  assertAnyPerm(ctx, "finance.view", "finance.request");
  return serialize(await db.financeCategory.findMany({ orderBy: [{ kind: "asc" }, { name: "asc" }] }));
}

export async function createFinanceCategory(ctx: AuthCtx, input: z.infer<typeof financeCategorySchema>) {
  assertAnyPerm(ctx, "settings.manage", "finance.edit");
  validateGroup(input.kind, input.group);
  const c = await db.financeCategory.create({ data: input });
  await audit(ctx, "finance_category.created", "finance_category", c.id, { summary: c.name, after: c });
  return serialize(c);
}

export async function updateFinanceCategory(ctx: AuthCtx, id: string, patch: Record<string, unknown>) {
  assertAnyPerm(ctx, "settings.manage", "finance.edit");
  const before = await db.financeCategory.findUnique({ where: { id } });
  if (!before) throw notFound();
  const input = financeCategorySchema.parse({ name: before.name, kind: before.kind, group: before.group, isArchived: before.isArchived, ...patch });
  validateGroup(input.kind, input.group);
  const after = await db.financeCategory.update({ where: { id }, data: input });
  await audit(ctx, "finance_category.updated", "finance_category", id, { summary: after.name, ...diff(before, after) });
  return serialize(after);
}

const INCOME_GROUPS: CategoryGroup[] = ["REVENUE", "OTHER_INCOME", "FINANCING_IN"];
function validateGroup(kind: string, group: CategoryGroup) {
  const isIncomeGroup = INCOME_GROUPS.includes(group);
  if ((kind === "INCOME") !== isIncomeGroup) throw badRequest("Группа не соответствует типу категории");
}

// ── Операции ──

const txInclude = {
  account: { select: { id: true, name: true } },
  toAccount: { select: { id: true, name: true } },
  category: { select: { id: true, name: true, group: true } },
  supplier: { select: { id: true, name: true } },
  outlet: { select: { id: true, name: true } },
  participant: { select: { id: true, displayName: true } },
} satisfies Prisma.TransactionInclude;

export interface TxFilter {
  from?: string;
  to?: string;
  outletId?: string;
  accountId?: string;
  status?: string;
  kind?: string;
  supplierId?: string;
}

async function txWhere(ctx: AuthCtx, f: TxFilter): Promise<Prisma.TransactionWhereInput> {
  const point = await assignedOutlet(ctx);
  const where: Prisma.TransactionWhereInput = { legalEntityId: { in: ctx.legalEntityIds } };
  if (f.from || f.to) where.date = { ...(f.from ? { gte: parseDateOnly(f.from) } : {}), ...(f.to ? { lte: parseDateOnly(f.to) } : {}) };
  if (point && f.outletId && f.outletId !== point.id) throw forbidden("Доступна только назначенная точка");
  if (point || f.outletId) where.outletId = point?.id ?? f.outletId;
  if (f.accountId) where.OR = [{ accountId: f.accountId }, { toAccountId: f.accountId }];
  if (f.status) where.status = f.status as never;
  if (f.kind) where.kind = f.kind as never;
  if (f.supplierId) where.supplierId = f.supplierId;
  return where;
}

export async function listTransactions(ctx: AuthCtx, f: TxFilter) {
  assertAnyPerm(ctx, "finance.view", "finance.request");
  const where = await txWhere(ctx, f);
  // Заявитель без права просмотра видит только собственные заявки.
  if (!can(ctx, "finance.view")) where.createdById = ctx.user.id;
  const rows = await db.transaction.findMany({ where, include: txInclude, orderBy: [{ date: "desc" }, { createdAt: "desc" }], take: 5000 });
  return serialize(rows);
}

export async function loadTxInputs(ctx: AuthCtx, f: TxFilter): Promise<TxInput[]> {
  const rows = await db.transaction.findMany({ where: await txWhere(ctx, f), include: { category: { select: { group: true, name: true } } } });
  return rows.map((t) => ({
    id: t.id,
    kind: t.kind,
    status: t.status,
    amountKop: toKop(t.amountKop),
    categoryId: t.categoryId,
    date: t.date.toISOString().slice(0, 10),
    accountId: t.accountId,
    toAccountId: t.toAccountId,
    categoryGroup: (t.category?.group ?? null) as CategoryGroup | null,
    categoryName: t.category?.name ?? null,
    description: t.description,
    recurrence: t.recurrence,
    recurrenceUntil: t.recurrenceUntil?.toISOString().slice(0, 10) ?? null,
    nonCash: t.nonCash,
  }));
}

async function validateTxRefs(ctx: AuthCtx, input: z.infer<typeof transactionSchema>) {
  const account = await db.account.findUnique({ where: { id: input.accountId } });
  if (!account) throw badRequest("Счёт не найден");
  assertEntity(ctx, account.legalEntityId);
  const point = await assignedOutlet(ctx);
  if (point) {
    await assertOutlet(ctx, input.outletId, account.legalEntityId);
    if (account.outletId && account.outletId !== point.id) throw forbidden("Доступны только счета своей точки или общий счёт компании");
  }
  if (account.isArchived) throw badRequest("Счёт в архиве");
  if (input.toAccountId) {
    const to = await db.account.findUnique({ where: { id: input.toAccountId } });
    if (!to || to.legalEntityId !== account.legalEntityId || (point && to.outletId && to.outletId !== point.id)) throw badRequest("Счёт получателя должен быть в том же юрлице");
  }
  if (input.categoryId) {
    const cat = await db.financeCategory.findUnique({ where: { id: input.categoryId } });
    if (!cat) throw badRequest("Категория не найдена");
    if (input.kind === "TRANSFER") throw badRequest("У перевода между счетами нет категории");
    if (cat.kind !== input.kind) throw badRequest("Категория не соответствует типу операции");
  }
  if (input.outletId) {
    const o = await db.outlet.findUnique({ where: { id: input.outletId } });
    if (!o || o.legalEntityId !== account.legalEntityId) throw badRequest("Точка не принадлежит юрлицу счёта");
  }
  return account.legalEntityId;
}

/**
 * Создание операции. Пользователь с «finance.request» без «finance.edit» создаёт только расход
 * со статусом «На согласовании». Расход без права согласования также уходит на согласование.
 */
export async function createTransaction(ctx: AuthCtx, input: z.infer<typeof transactionSchema>) {
  assertAnyPerm(ctx, "finance.edit", "finance.request");
  let status = input.status;
  if (!can(ctx, "finance.edit")) {
    if (input.kind !== "EXPENSE") throw forbidden("Можно создавать только заявки на расход");
    status = "PENDING_APPROVAL";
  } else if (input.kind === "EXPENSE" && !canSelfApprove(ctx) && status !== "CANCELLED") {
    status = "PENDING_APPROVAL";
  }
  if (input.kind === "EXPENSE" && status !== "PENDING_APPROVAL" && status !== "CANCELLED") assertFreshFactor(ctx);
  const point = await assignedOutlet(ctx);
  if (point && !input.outletId) input = { ...input, outletId: point.id };
  const legalEntityId = await validateTxRefs(ctx, input);
  const t = await db.transaction.create({
    data: {
      ...toDb({ ...input, status }),
      legalEntityId,
      createdById: ctx.user.id,
      ...(status !== "PENDING_APPROVAL" && status !== "CANCELLED" && input.kind === "EXPENSE" ? { approvedById: ctx.user.id, approvedAt: new Date() } : {}),
    },
    include: txInclude,
  });
  await audit(ctx, "transaction.created", "transaction", t.id, { summary: `${t.description} (${t.status})`, after: t });
  if (t.status === "PENDING_APPROVAL") {
    const { notify } = await import("../integrations");
    void notify(`Заявка на расход ${(Number(t.amountKop) / 100).toLocaleString("ru-RU")} ₽ ждёт согласования`, `approval:${t.id}`, "approvals");
  }
  return serialize(t);
}

const TX_KEYS = ["accountId", "toAccountId", "outletId", "categoryId", "kind", "status", "amountKop", "date", "description", "counterparty", "supplierId", "participantId", "recurrence", "recurrenceUntil"] as const;

export async function updateTransaction(ctx: AuthCtx, id: string, patch: Record<string, unknown>) {
  assertPerm(ctx, "finance.edit");
  const before = await db.transaction.findUnique({ where: { id } });
  if (!before) throw notFound("Операция не найдена");
  await assertOutlet(ctx, before.outletId, before.legalEntityId);
  const previous = transactionSchema.parse(asInput(before, TX_KEYS));
  const input = transactionSchema.parse({ ...previous, ...patch });
  const material = TX_KEYS.some((key) => key !== "status" && (previous[key] ?? null) !== (input[key] ?? null));
  if (before.status === "COMPLETED" && (material || input.status !== before.status)) throw forbidden("Проведённую операцию изменяйте через отдельную корректировку");
  if (before.kind !== input.kind) throw badRequest("Вид операции нельзя менять после записи");
  if (before.status === "CANCELLED" && input.status !== "CANCELLED") throw forbidden("Отменённую операцию нельзя восстановить напрямую");
  if (before.status === "PENDING_APPROVAL" && input.status !== "PENDING_APPROVAL" && input.status !== "CANCELLED") {
    throw forbidden("Согласуйте расход отдельным действием");
  }
  const reapprove = input.kind === "EXPENSE" && material && input.status !== "CANCELLED";
  if (!reapprove && input.kind === "EXPENSE" && input.status === "COMPLETED" && !before.approvedAt) throw forbidden("Расход должен быть согласован");
  await validateTxRefs(ctx, input);
  const after = await db.transaction.update({
    where: { id, updatedAt: before.updatedAt },
    data: reapprove ? { ...toDb({ ...input, status: "PENDING_APPROVAL" }), approvedAt: null, approvedById: null } : toDb(input),
    include: txInclude,
  });
  await audit(ctx, "transaction.updated", "transaction", id, { summary: after.description, ...diff(before, after) });
  return serialize(after);
}

/** Расход без согласования другого человека: только у собственника и гендиректора. Финменеджер согласует чужие заявки, но не свои. */
function canSelfApprove(ctx: AuthCtx) {
  return can(ctx, "finance.approve") && (ctx.user.role === "OWNER" || ctx.user.role === "CEO");
}

export async function approveTransaction(ctx: AuthCtx, id: string, decision: "approve" | "reject") {
  assertPerm(ctx, "finance.approve");
  assertFreshFactor(ctx);
  const before = await db.transaction.findUnique({ where: { id } });
  if (!before) throw notFound("Операция не найдена");
  if (before.createdById === ctx.user.id && !canSelfApprove(ctx)) throw forbidden("Свою заявку на расход согласует другой человек");
  await assertOutlet(ctx, before.outletId, before.legalEntityId);
  if (before.status !== "PENDING_APPROVAL") throw badRequest("Операция не ожидает согласования");
  const after = await db.transaction.update({
    where: { id, updatedAt: before.updatedAt, status: "PENDING_APPROVAL" },
    data: decision === "approve" ? { status: "PLANNED", approvedById: ctx.user.id, approvedAt: new Date() } : { status: "CANCELLED" },
  });
  await audit(ctx, decision === "approve" ? "transaction.approved" : "transaction.rejected", "transaction", id, { summary: before.description, ...diff(before, after) });
  return serialize(after);
}

export async function deleteTransaction(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "finance.edit");
  const before = await db.transaction.findUnique({ where: { id }, include: { budgetPayment: true } });
  if (!before) throw notFound("Операция не найдена");
  await assertOutlet(ctx, before.outletId, before.legalEntityId);
  if (before.budgetPayment) throw badRequest("Операция связана с оплатой по смете открытия — отмените её (статус «Отменено») вместо удаления");
  if (before.status === "COMPLETED" || before.approvedAt) throw forbidden("Проведённую или согласованную операцию нельзя удалить");
  await db.transaction.delete({ where: { id, updatedAt: before.updatedAt } });
  await audit(ctx, "transaction.deleted", "transaction", id, { summary: before.description, before });
  return { ok: true };
}

// ── Отчёты ──

export function defaultPeriod(from?: string, to?: string) {
  const today = todayMsk();
  return { from: from ?? startOfMonth(addDays(today, -150)), to: to ?? today };
}

export async function financeReport(ctx: AuthCtx, q: { from?: string; to?: string; outletId?: string }) {
  assertPerm(ctx, "finance.view");
  const { from, to } = defaultPeriod(q.from, q.to);
  const today = todayMsk();
  const all = await loadTxInputs(ctx, { outletId: q.outletId });
  const accounts = await db.account.findMany({ where: { legalEntityId: { in: ctx.legalEntityIds }, isArchived: false } });
  const accInputs = accounts.map((a) => ({ id: a.id, name: a.name, openingBalanceKop: toKop(a.openingBalanceKop), openingDate: a.openingDate.toISOString().slice(0, 10) }));
  const balances = accountBalances(accInputs, q.outletId ? await loadTxInputs(ctx, {}) : all, today);
  const totalBalance = [...balances.values()].reduce((a, b) => a + b, 0);
  const horizon = addDays(today, 60);
  return {
    period: { from, to },
    pnl: profitAndLoss(all, from, to),
    cashFlow: cashFlowByMonth(all, from, to),
    balances: accInputs.map((a) => ({ id: a.id, name: a.name, balanceKop: balances.get(a.id) ?? 0 })),
    totalBalance,
    calendar: paymentCalendar(all, today, horizon, today, totalBalance),
    calendarRange: { from: today, to: horizon },
    debts: receivablesPayables(all),
    pendingApproval: all.filter((t) => t.status === "PENDING_APPROVAL").length,
    hasAccounts: accounts.length > 0,
    txCount: all.length,
  };
}

export async function calendar(ctx: AuthCtx, q: { from?: string; to?: string }) {
  assertPerm(ctx, "finance.view");
  const today = todayMsk();
  const from = q.from ?? today;
  const to = q.to ?? addDays(today, 90);
  const all = await loadTxInputs(ctx, {});
  const accounts = await db.account.findMany({ where: { legalEntityId: { in: ctx.legalEntityIds }, isArchived: false } });
  const balances = accountBalances(
    accounts.map((a) => ({ id: a.id, name: a.name, openingBalanceKop: toKop(a.openingBalanceKop), openingDate: a.openingDate.toISOString().slice(0, 10) })),
    all,
    today,
  );
  const start = [...balances.values()].reduce((a, b) => a + b, 0);
  return { from, to, startBalance: start, entries: paymentCalendar(all, from, to, today, start) };
}
