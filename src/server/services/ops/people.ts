import { assignedOutlet, assertOutlet } from "../../auth/outlet-scope";
import { db } from "../../db";
import { assertPerm, can, type AuthCtx } from "../../auth/context";
import { badRequest, conflict, forbidden, notFound } from "../../errors";
import { audit } from "../../audit";
import { serialize } from "../common";
import type { ResourceDef } from "../resource";
import { accrual, shiftMinutes } from "@/lib/calc/payroll";
import { parseDateOnly } from "@/lib/dates";
import { rewardStatusOnStatus } from "../earnings";
import { documentSchema, employeeSchema, financeBudgetSchema, shiftSchema, workTaskSchema } from "@/lib/schemas-ops";

/** Ставки видны только с правом staff.pay. */
function hidePay(ctx: AuthCtx, row: Record<string, unknown>) {
  if (!can(ctx, "staff.pay")) row.rateKop = null;
  return row;
}

export const employeeDef: ResourceDef = {
  key: "employees", model: "employee", label: "Сотрудник", titleField: "fullName", schema: employeeSchema,
  view: ["staff.view"], edit: "staff.edit", entityScoped: true, orderBy: { fullName: "asc" },
  include: { outlet: { select: { id: true, name: true } }, user: { select: { id: true, email: true, role: true } } },
  present: hidePay,
  prepare: async (ctx, data, before) => {
    if (ctx.user.role === "OUTLET_MANAGER" && (data.userId ?? null) !== (before?.userId ?? null)) {
      throw forbidden("Привязку учётной записи может менять только руководство компании");
    }
    // Без права staff.pay ставку изменить нельзя: сохраняем прежнюю.
    if (!can(ctx, "staff.pay")) data.rateKop = before ? before.rateKop : null;
    if (data.firedOn && data.hiredOn && (data.firedOn as Date) < (data.hiredOn as Date)) throw badRequest("Дата увольнения раньше приёма", { fieldErrors: { firedOn: ["Раньше приёма"] } });
    if (data.firedOn) data.status = "FIRED";
    return data;
  },
};

export const shiftDef: ResourceDef = {
  key: "shifts", model: "shift", label: "Смена", titleField: "date", schema: shiftSchema,
  view: ["staff.view"], edit: "staff.edit", orderBy: [{ date: "asc" }, { startTime: "asc" }],
  where: (ctx) => ({ employee: { legalEntityId: { in: ctx.legalEntityIds } } }),
  include: { employee: { select: { id: true, fullName: true, position: true } } },
  prepare: async (ctx, data) => {
    const e = await db.employee.findUnique({ where: { id: data.employeeId as string } });
    if (!e || !ctx.legalEntityIds.includes(e.legalEntityId)) throw badRequest("Сотрудник не найден", { fieldErrors: { employeeId: ["Не найден"] } });
    await assertOutlet(ctx, e.outletId, e.legalEntityId);
    if (e.status === "FIRED") throw badRequest("Сотрудник уволен");
    if (!data.outletId) data.outletId = e.outletId;
    return data;
  },
};

/** Табель за период: часы, смены, оценка начислений (при праве staff.pay). */
export async function timesheet(ctx: AuthCtx, q: { from: string; to: string }) {
  assertPerm(ctx, "staff.view");
  const point = await assignedOutlet(ctx);
  const shifts = await db.shift.findMany({
    where: { outletId: point?.id, date: { gte: parseDateOnly(q.from), lte: parseDateOnly(q.to) }, employee: { legalEntityId: { in: ctx.legalEntityIds } } },
    include: { employee: true },
  });
  const pay = can(ctx, "staff.pay");
  const by = new Map<string, { employeeId: string; fullName: string; position: string; planned: number; done: number; absent: number; minutes: number; plannedMinutes: number; accrualKop: number | null }>();
  for (const s of shifts) {
    const e = s.employee;
    const cur = by.get(e.id) ?? { employeeId: e.id, fullName: e.fullName, position: e.position, planned: 0, done: 0, absent: 0, minutes: 0, plannedMinutes: 0, accrualKop: null };
    const m = shiftMinutes(s.startTime, s.endTime, s.breakMinutes);
    if (s.status === "DONE") { cur.done++; cur.minutes += m; }
    else if (s.status === "ABSENT") cur.absent++;
    else { cur.planned++; cur.plannedMinutes += m; }
    by.set(e.id, cur);
  }
  const emps = new Map((await db.employee.findMany({ where: { id: { in: [...by.keys()] } } })).map((e) => [e.id, e]));
  return [...by.values()].map((r) => {
    const e = emps.get(r.employeeId)!;
    return { ...r, payType: e.payType, accrualKop: pay ? accrual({ payType: e.payType, rateKop: e.rateKop === null ? null : Number(e.rateKop), minutes: r.minutes, shifts: r.done }) : null };
  }).sort((a, b) => a.fullName.localeCompare(b.fullName, "ru"));
}

// ── Документы ──
export const documentDef: ResourceDef = {
  key: "documents", model: "document", label: "Документ", titleField: "title", schema: documentSchema,
  view: ["documents.view"], edit: "documents.edit", entityScoped: true, entityOptional: true, trackCreator: true,
  orderBy: [{ docDate: "desc" }, { createdAt: "desc" }],
  include: { supplier: { select: { id: true, name: true } } },
  beforeDelete: async (_c, row) => {
    if (await db.attachment.count({ where: { entityType: "document", entityId: row.id as string } })) throw conflict("Сначала удалите прикреплённые файлы");
  },
};

// ── Задачи ──
export const workTaskDef: ResourceDef = {
  key: "work-tasks", model: "workTask", label: "Задача", titleField: "title", schema: workTaskSchema,
  view: ["tasks.view"], edit: "tasks.edit", trackCreator: true,
  orderBy: [{ status: "asc" }, { dueDate: "asc" }],
  include: { assignee: { select: { id: true, name: true } } },
  // Без права редактирования чужих задач (tasks.view only) видны только свои.
  where: (ctx) => (can(ctx, "tasks.edit") ? undefined : { assigneeId: ctx.user.id }),
  prepare: async (ctx, data, before) => {
    const point = await assignedOutlet(ctx);
    if (point && data.assigneeId) {
      const employee = await db.employee.findUnique({ where: { userId: data.assigneeId as string }, select: { outletId: true, legalEntityId: true } });
      if (employee?.outletId !== point.id || employee.legalEntityId !== point.legalEntityId) throw forbidden("Исполнитель должен работать на вашей точке");
    }
    if (data.status === "DONE" && before?.status !== "DONE") data.completedAt = new Date();
    if (data.status !== "DONE") data.completedAt = null;
    // Награда за задачу: после «Готово» ждёт подтверждения руководителя (раздел «Мотивация»).
    const prev = (before?.rewardStatus as string | null | undefined) ?? null;
    if (prev === "CONFIRMED" || prev === "REJECTED") {
      if (before && (before.rewardKop !== data.rewardKop || before.metricKey !== data.metricKey || before.assigneeId !== data.assigneeId)) throw conflict("Награда по задаче уже рассмотрена — её сумму и исполнителя менять нельзя");
    } else {
      data.rewardStatus = rewardStatusOnStatus({ rewardKop: (data.rewardKop as number | null) ?? null, metricKey: (data.metricKey as string | null) ?? null, rewardStatus: prev }, String(data.status));
    }
    return data;
  },
};

// ── Бюджеты (финплан) ──
export const financeBudgetDef: ResourceDef = {
  key: "finance-budgets", model: "financeBudget", label: "Бюджет", titleField: "month", schema: financeBudgetSchema,
  view: ["finance.view"], edit: "finance.edit", entityScoped: true, orderBy: [{ month: "desc" }],
  include: { category: { select: { id: true, name: true, kind: true } } },
};

/** Исполнитель отмечает статус своей задачи (достаточно права tasks.view). */
export async function setTaskStatus(ctx: AuthCtx, id: string, status: "TODO" | "IN_PROGRESS" | "BLOCKED" | "DONE") {
  assertPerm(ctx, "tasks.view");
  const t = await db.workTask.findUnique({ where: { id } });
  if (!t) throw notFound("Задача не найдена");
  await assertOutlet(ctx, t.outletId);
  if (!can(ctx, "tasks.edit") && t.assigneeId !== ctx.user.id) throw forbidden("Это не ваша задача");
  const upd = await db.workTask.update({ where: { id, updatedAt: t.updatedAt }, data: { status, completedAt: status === "DONE" ? new Date() : null, rewardStatus: rewardStatusOnStatus(t, status) as never } });
  await audit(ctx, "work-tasks.status", "work-tasks", id, { summary: `${t.title}: ${t.status} → ${status}` });
  return serialize(upd);
}
