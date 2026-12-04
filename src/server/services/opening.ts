import { assignedOutlet, assertOutlet } from "../auth/outlet-scope";
import { assertFreshFactor } from "../auth/privileged-policy";
import { db } from "../db";
import { audit } from "../audit";
import { assertPerm, type AuthCtx } from "../auth/context";
import { badRequest, notFound } from "../errors";
import { asInput, diff, serialize, toDb } from "./common";
import { budgetSummary, itemFigures, type BudgetItemInput } from "@/lib/calc/budget";
import { toKop } from "@/lib/money";
import { budgetItemSchema, budgetPaymentSchema, projectSchema, taskSchema } from "@/lib/schemas";
import type { z } from "zod";

export const OPENING_EXPENSE_CATEGORY = "Вложения в открытие точки";

async function loadProject(ctx: AuthCtx, id: string) {
  const p = await db.openingProject.findUnique({ where: { id } });
  if (!p) throw notFound("Проект не найден");
  await assertOutlet(ctx, p.outletId, p.legalEntityId);
  return p;
}

async function loadItem(ctx: AuthCtx, id: string) {
  const item = await db.budgetItem.findUnique({ where: { id }, include: { project: true } });
  if (!item) throw notFound("Позиция не найдена");
  await assertOutlet(ctx, item.project.outletId, item.project.legalEntityId);
  return item;
}

export async function listCategories(ctx: AuthCtx) {
  assertPerm(ctx, "opening.view");
  return db.openingCategory.findMany({ orderBy: { sortOrder: "asc" } });
}

type ItemRow = Awaited<ReturnType<typeof fetchItems>>[number];
function fetchItems(projectIds: string[]) {
  return db.budgetItem.findMany({
    where: { projectId: { in: projectIds } },
    include: {
      category: true,
      payments: { orderBy: { paidAt: "asc" } },
      supplier: { select: { id: true, name: true } },
      responsible: { select: { id: true, name: true } },
    },
    orderBy: [{ category: { sortOrder: "asc" } }, { createdAt: "asc" }],
  });
}

function calcInput(i: ItemRow): BudgetItemInput {
  return {
    id: i.id,
    name: i.name,
    categoryId: i.categoryId,
    categoryName: i.category.name,
    plannedKop: toKop(i.plannedKop),
    actualCostKop: i.actualCostKop === null ? null : toKop(i.actualCostKop),
    status: i.status,
    payments: i.payments.map((p) => ({ amountKop: toKop(p.amountKop), confirmed: p.confirmed })),
  };
}

export async function listProjects(ctx: AuthCtx) {
  assertPerm(ctx, "opening.view");
  const projects = await db.openingProject.findMany({
    where: { legalEntityId: { in: ctx.legalEntityIds }, outletId: (await assignedOutlet(ctx))?.id },
    include: { outlet: { select: { id: true, name: true } }, tasks: { select: { status: true } } },
    orderBy: { createdAt: "desc" },
  });
  const items = await fetchItems(projects.map((p) => p.id));
  return projects.map((p) => {
    const summary = budgetSummary(items.filter((i) => i.projectId === p.id).map(calcInput), p.budgetLimitKop === null ? null : toKop(p.budgetLimitKop));
    return {
      ...serialize(p),
      tasks: undefined,
      taskTotal: p.tasks.length,
      taskDone: p.tasks.filter((t) => t.status === "DONE").length,
      summary,
    };
  });
}

export async function getProject(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "opening.view");
  const p = await db.openingProject.findUnique({
    where: { id },
    include: { outlet: { select: { id: true, name: true } }, legalEntity: { select: { id: true, name: true } } },
  });
  if (!p) throw notFound("Проект не найден");
  await assertOutlet(ctx, p.outletId, p.legalEntityId);
  const [items, tasks, attachments] = await Promise.all([
    fetchItems([id]),
    db.projectTask.findMany({ where: { projectId: id }, include: { assignee: { select: { id: true, name: true } } }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] }),
    db.attachment.findMany({ where: { OR: [{ entityType: "project", entityId: id }, { entityType: "budgetItem", entityId: { in: (await db.budgetItem.findMany({ where: { projectId: id }, select: { id: true } })).map((x) => x.id) } }] }, orderBy: { createdAt: "desc" } }),
  ]);
  const inputs = items.map(calcInput);
  return {
    project: serialize(p),
    items: items.map((i, idx) => ({ ...serialize(i), figures: itemFigures(inputs[idx]) })),
    summary: budgetSummary(inputs, p.budgetLimitKop === null ? null : toKop(p.budgetLimitKop)),
    tasks: serialize(tasks),
    attachments: serialize(attachments),
  };
}

export async function createProject(ctx: AuthCtx, input: z.infer<typeof projectSchema>) {
  assertPerm(ctx, "opening.edit");
  await assertOutlet(ctx, input.outletId, input.legalEntityId);
  const p = await db.openingProject.create({ data: { ...toDb(input), createdById: ctx.user.id } });
  await audit(ctx, "project.created", "project", p.id, { summary: p.name, after: p });
  return serialize(p);
}

const PROJECT_KEYS = Object.keys(projectSchema.shape);
export async function updateProject(ctx: AuthCtx, id: string, patch: Record<string, unknown>) {
  assertPerm(ctx, "opening.edit");
  const before = await loadProject(ctx, id);
  const input = projectSchema.parse({ ...asInput(before, PROJECT_KEYS), ...patch });
  await assertOutlet(ctx, input.outletId, input.legalEntityId);
  const after = await db.openingProject.update({ where: { id }, data: toDb(input) });
  await audit(ctx, "project.updated", "project", id, { summary: after.name, ...diff(before, after) });
  return serialize(after);
}

export async function deleteProject(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "opening.edit");
  const before = await loadProject(ctx, id);
  const confirmedPayments = await db.budgetPayment.count({ where: { item: { projectId: id }, confirmed: true } });
  if (confirmedPayments > 0) throw badRequest("В проекте есть подтверждённые оплаты — переведите проект в статус «Отменён» вместо удаления");
  await db.openingProject.delete({ where: { id } });
  await audit(ctx, "project.deleted", "project", id, { summary: before.name, before });
  return { ok: true };
}

// ── Позиции сметы ──

export async function createItem(ctx: AuthCtx, projectId: string, input: z.infer<typeof budgetItemSchema>) {
  assertPerm(ctx, "opening.edit");
  await loadProject(ctx, projectId);
  const item = await db.budgetItem.create({ data: { ...toDb(input), projectId } });
  await audit(ctx, "budget_item.created", "budget_item", item.id, { summary: item.name, after: item });
  return serialize(item);
}

const ITEM_KEYS = Object.keys(budgetItemSchema.shape);
export async function updateItem(ctx: AuthCtx, id: string, patch: Record<string, unknown>) {
  assertPerm(ctx, "opening.edit");
  const { project: _p, ...before } = await loadItem(ctx, id);
  void _p;
  const input = budgetItemSchema.parse({ ...asInput(before, ITEM_KEYS), ...patch });
  const after = await db.budgetItem.update({ where: { id }, data: toDb(input) });
  await audit(ctx, "budget_item.updated", "budget_item", id, { summary: after.name, ...diff(before, after) });
  return serialize(after);
}

export async function deleteItem(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "opening.edit");
  const item = await loadItem(ctx, id);
  if (await db.budgetPayment.count({ where: { itemId: id, confirmed: true } })) {
    throw badRequest("По позиции есть подтверждённые оплаты — отмените позицию вместо удаления");
  }
  await db.budgetItem.delete({ where: { id } });
  await audit(ctx, "budget_item.deleted", "budget_item", id, { summary: item.name, before: { ...item, project: undefined } });
  return { ok: true };
}

// ── Оплаты по позициям ──

async function createLinkedTransaction(ctx: AuthCtx, legalEntityId: string, accountId: string, amountKop: bigint, paidAt: Date, itemName: string, supplierId: string | null) {
  assertPerm(ctx, "finance.edit");
  const account = await db.account.findUnique({ where: { id: accountId } });
  if (!account || account.legalEntityId !== legalEntityId) throw badRequest("Счёт не найден в этом юрлице");
  const category = await db.financeCategory.upsert({
    where: { name_kind: { name: OPENING_EXPENSE_CATEGORY, kind: "EXPENSE" } },
    update: {},
    create: { name: OPENING_EXPENSE_CATEGORY, kind: "EXPENSE", group: "CAPEX", isSystem: true },
  });
  return db.transaction.create({
    data: {
      legalEntityId, accountId, categoryId: category.id, kind: "EXPENSE", status: "COMPLETED", amountKop, date: paidAt,
      description: `Открытие: ${itemName}`, supplierId, createdById: ctx.user.id, approvedById: ctx.user.id, approvedAt: new Date(),
    },
  });
}

export async function createPayment(ctx: AuthCtx, itemId: string, input: z.infer<typeof budgetPaymentSchema>) {
  assertPerm(ctx, "opening.edit");
  if (input.confirmed) {
    assertPerm(ctx, "opening.payments.confirm");
    assertFreshFactor(ctx);
  }
  const item = await loadItem(ctx, itemId);
  const data = toDb(input) as { amountKop: bigint; paidAt: Date };
  let transactionId: string | null = null;
  if (input.confirmed && input.accountId) {
    const tx = await createLinkedTransaction(ctx, item.project.legalEntityId, input.accountId, data.amountKop, data.paidAt, item.name, item.supplierId);
    transactionId = tx.id;
  }
  const payment = await db.budgetPayment.create({
    data: {
      amountKop: data.amountKop,
      paidAt: data.paidAt,
      confirmed: input.confirmed,
      accountId: input.accountId,
      comment: input.comment,
      itemId,
      transactionId,
      createdById: ctx.user.id,
      ...(input.confirmed ? { confirmedAt: new Date(), confirmedById: ctx.user.id } : {}),
    },
  });
  await audit(ctx, input.confirmed ? "budget_payment.created_confirmed" : "budget_payment.created", "budget_payment", payment.id, {
    summary: `${item.name}: ${input.confirmed ? "подтверждённая" : "неподтверждённая"} оплата`,
    after: payment,
  });
  return serialize(payment);
}

export async function confirmPayment(ctx: AuthCtx, id: string, accountId: string | null) {
  assertPerm(ctx, "opening.payments.confirm");
  assertFreshFactor(ctx);
  const p = await db.budgetPayment.findUnique({ where: { id }, include: { item: { include: { project: true } } } });
  if (!p) throw notFound("Оплата не найдена");
  await assertOutlet(ctx, p.item.project.outletId, p.item.project.legalEntityId);
  if (p.confirmed) throw badRequest("Оплата уже подтверждена");
  // Атомарная отметка: повторное/параллельное подтверждение не создаст вторую операцию.
  const claimed = await db.budgetPayment.updateMany({
    where: { id, confirmed: false },
    data: { confirmed: true, confirmedAt: new Date(), confirmedById: ctx.user.id, accountId },
  });
  if (claimed.count === 0) throw badRequest("Оплата уже подтверждена");
  let after = await db.budgetPayment.findUniqueOrThrow({ where: { id } });
  if (accountId) {
    try {
      const tx = await createLinkedTransaction(ctx, p.item.project.legalEntityId, accountId, p.amountKop, p.paidAt, p.item.name, p.item.supplierId);
      after = await db.budgetPayment.update({ where: { id }, data: { transactionId: tx.id } });
    } catch (e) {
      await db.budgetPayment.update({ where: { id }, data: { confirmed: false, confirmedAt: null, confirmedById: null, accountId: null } });
      throw e;
    }
  }
  await audit(ctx, "budget_payment.confirmed", "budget_payment", id, { summary: `${p.item.name}: оплата подтверждена`, after });
  return serialize(after);
}

export async function deletePayment(ctx: AuthCtx, id: string) {
  const p = await db.budgetPayment.findUnique({ where: { id }, include: { item: { include: { project: true } } } });
  if (!p) throw notFound("Оплата не найдена");
  assertPerm(ctx, p.confirmed ? "opening.payments.confirm" : "opening.edit");
  if (p.confirmed) assertFreshFactor(ctx);
  await assertOutlet(ctx, p.item.project.outletId, p.item.project.legalEntityId);
  if (p.transactionId) throw badRequest("Оплата связана с финансовой операцией — сначала отмените операцию в «Финансах»");
  await db.budgetPayment.delete({ where: { id } });
  await audit(ctx, "budget_payment.deleted", "budget_payment", id, { summary: p.item.name, before: { ...p, item: undefined } });
  return { ok: true };
}

// ── Задачи и чек-листы ──

export async function createTask(ctx: AuthCtx, projectId: string, input: z.infer<typeof taskSchema>) {
  assertPerm(ctx, "opening.edit");
  await loadProject(ctx, projectId);
  const max = await db.projectTask.aggregate({ where: { projectId }, _max: { sortOrder: true } });
  const task = await db.projectTask.create({
    data: { ...toDb(input), projectId, sortOrder: (max._max.sortOrder ?? 0) + 1, completedAt: input.status === "DONE" ? new Date() : null },
  });
  await audit(ctx, "task.created", "task", task.id, { summary: task.title, after: task });
  return serialize(task);
}

const TASK_KEYS = Object.keys(taskSchema.shape);
export async function updateTask(ctx: AuthCtx, id: string, patch: Record<string, unknown>) {
  assertPerm(ctx, "opening.edit");
  const before = await db.projectTask.findUnique({ where: { id }, include: { project: true } });
  if (!before) throw notFound("Задача не найдена");
  await assertOutlet(ctx, before.project.outletId, before.project.legalEntityId);
  const { project: _p, ...plain } = before;
  void _p;
  const input = taskSchema.parse({ ...asInput(plain, TASK_KEYS), ...patch });
  const after = await db.projectTask.update({
    where: { id },
    data: { ...toDb(input), completedAt: input.status === "DONE" ? (before.completedAt ?? new Date()) : null },
  });
  await audit(ctx, "task.updated", "task", id, { summary: after.title, ...diff(plain, after) });
  return serialize(after);
}

export async function deleteTask(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "opening.edit");
  const t = await db.projectTask.findUnique({ where: { id }, include: { project: true } });
  if (!t) throw notFound("Задача не найдена");
  await assertOutlet(ctx, t.project.outletId, t.project.legalEntityId);
  await db.projectTask.delete({ where: { id } });
  await audit(ctx, "task.deleted", "task", id, { summary: t.title, before: { ...t, project: undefined } });
  return { ok: true };
}

/** Данные для экспорта сметы. */
export async function budgetExportRows(ctx: AuthCtx, projectId: string) {
  const data = await getProject(ctx, projectId);
  return {
    title: `Смета: ${data.project.name}`,
    rows: data.items.map((i) => ({
      category: i.category.name,
      name: i.name,
      quantity: i.quantity,
      planned: i.figures.planned,
      fact: i.figures.fact,
      paid: i.figures.paid,
      remaining: i.figures.remaining,
      paymentStatus: i.figures.paymentStatus,
      status: i.status,
      supplier: i.supplier?.name ?? "",
      responsible: i.responsible?.name ?? "",
      dueDate: i.dueDate ?? "",
      fundingSource: i.fundingSource,
      comment: i.comment ?? "",
    })),
    summary: data.summary,
  };
}
