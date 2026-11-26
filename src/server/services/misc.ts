import { db } from "../db";
import { assertPerm, can, type AuthCtx } from "../auth/context";
import { serialize } from "./common";
import { budgetSummary, warningText } from "@/lib/calc/budget";
import { formatRub, toKop } from "@/lib/money";
import { todayMsk, addDays, parseDateOnly } from "@/lib/dates";
import type { Prisma } from "@/generated/prisma/client";

export interface SearchResult { type: string; id: string; title: string; subtitle?: string; href: string }

/** Глобальный поиск: возвращает только объекты, к которым у пользователя есть доступ. */
export async function search(ctx: AuthCtx, q: string): Promise<SearchResult[]> {
  assertPerm(ctx, "dashboard.view");
  const term = q.trim();
  if (term.length < 2) return [];
  const contains = { contains: term, mode: "insensitive" as const };
  const out: SearchResult[] = [];
  const ents = { in: ctx.legalEntityIds };
  if (can(ctx, "opening.view")) {
    const [projects, items] = await Promise.all([
      db.openingProject.findMany({ where: { legalEntityId: ents, OR: [{ name: contains }, { address: contains }, { city: contains }] }, take: 5 }),
      db.budgetItem.findMany({ where: { project: { legalEntityId: ents }, OR: [{ name: contains }, { comment: contains }] }, include: { project: true }, take: 8 }),
    ]);
    out.push(...projects.map((p) => ({ type: "Проект открытия", id: p.id, title: p.name, subtitle: p.city, href: `/opening/${p.id}` })));
    out.push(...items.map((i) => ({ type: "Позиция сметы", id: i.id, title: i.name, subtitle: i.project.name, href: `/opening/${i.projectId}?item=${i.id}` })));
  }
  if (can(ctx, "suppliers.view")) {
    const s = await db.supplier.findMany({ where: { OR: [{ name: contains }, { inn: contains }, { assortment: contains }] }, take: 6 });
    out.push(...s.map((x) => ({ type: "Поставщик", id: x.id, title: x.name, subtitle: x.inn ?? undefined, href: `/suppliers/${x.id}` })));
  }
  if (can(ctx, "investments.view")) {
    const p = await db.participant.findMany({ where: { legalEntityId: ents, displayName: contains }, take: 5 });
    out.push(...p.map((x) => ({ type: "Участник ООО", id: x.id, title: x.displayName, href: `/investments/${x.id}` })));
  }
  if (can(ctx, "finance.view")) {
    const t = await db.transaction.findMany({ where: { legalEntityId: ents, OR: [{ description: contains }, { counterparty: contains }] }, orderBy: { date: "desc" }, take: 8 });
    out.push(...t.map((x) => ({ type: "Операция", id: x.id, title: x.description, subtitle: `${x.date.toISOString().slice(0, 10)} · ${formatRub(toKop(x.amountKop))}`, href: `/finance?q=${encodeURIComponent(x.description)}` })));
  }
  if (can(ctx, "users.manage")) {
    const u = await db.user.findMany({ where: { OR: [{ name: contains }, { email: contains }] }, take: 5 });
    out.push(...u.map((x) => ({ type: "Пользователь", id: x.id, title: x.name, subtitle: x.email, href: `/settings/users` })));
  }
  return out;
}

export async function listAudit(ctx: AuthCtx, q: { entityType?: string; userId?: string; action?: string; cursor?: string; limit?: number }) {
  assertPerm(ctx, "audit.view");
  const where: Prisma.AuditLogWhereInput = {};
  if (q.entityType) where.entityType = q.entityType;
  if (q.userId) where.userId = q.userId;
  if (q.action) where.action = { contains: q.action };
  const limit = Math.min(q.limit ?? 100, 500);
  const rows = await db.auditLog.findMany({
    where,
    include: { user: { select: { id: true, name: true, email: true } } },
    orderBy: { createdAt: "desc" },
    take: limit + 1,
    ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
  });
  const hasMore = rows.length > limit;
  return { rows: serialize(rows.slice(0, limit)), nextCursor: hasMore ? rows[limit - 1].id : null };
}

export interface Notice { id: string; level: "critical" | "warning" | "info"; title: string; detail?: string; href?: string }

/** Уведомления вычисляются из сохранённых данных: превышения бюджета, просрочки, согласования, безопасность. */
export async function notifications(ctx: AuthCtx): Promise<Notice[]> {
  const out: Notice[] = [];
  const today = todayMsk();
  const ents = { in: ctx.legalEntityIds };
  if (can(ctx, "opening.view")) {
    const projects = await db.openingProject.findMany({
      where: { legalEntityId: ents, status: { in: ["DRAFT", "ACTIVE", "ON_HOLD"] } },
      include: { items: { include: { category: true, payments: true } }, tasks: true },
    });
    for (const p of projects) {
      const s = budgetSummary(
        p.items.map((i) => ({
          id: i.id, name: i.name, categoryId: i.categoryId, categoryName: i.category.name, plannedKop: toKop(i.plannedKop),
          actualCostKop: i.actualCostKop === null ? null : toKop(i.actualCostKop), status: i.status,
          payments: i.payments.map((x) => ({ amountKop: toKop(x.amountKop), confirmed: x.confirmed })),
        })),
        p.budgetLimitKop === null ? null : toKop(p.budgetLimitKop),
      );
      s.warnings.slice(0, 5).forEach((w, i) => out.push({ id: `bw-${p.id}-${i}`, level: "warning", title: "Превышение бюджета", detail: warningText(w, (k) => formatRub(k)), href: `/opening/${p.id}` }));
      const overdue = p.tasks.filter((t) => t.status !== "DONE" && t.dueDate && t.dueDate < parseDateOnly(today));
      if (overdue.length) out.push({ id: `ot-${p.id}`, level: "warning", title: `Просрочено задач: ${overdue.length}`, detail: p.name, href: `/opening/${p.id}?tab=tasks` });
      const dueItems = p.items.filter((i) => i.status !== "CANCELLED" && i.dueDate && i.dueDate <= parseDateOnly(addDays(today, 7)) && i.payments.filter((x) => x.confirmed).length === 0);
      if (dueItems.length) out.push({ id: `di-${p.id}`, level: "info", title: `Сроки по смете в ближайшие 7 дней: ${dueItems.length}`, detail: p.name, href: `/opening/${p.id}` });
    }
  }
  if (can(ctx, "finance.approve")) {
    const n = await db.transaction.count({ where: { legalEntityId: ents, status: "PENDING_APPROVAL" } });
    if (n) out.push({ id: "approve", level: "info", title: `Ожидают согласования: ${n}`, href: "/finance?status=PENDING_APPROVAL" });
  }
  if (can(ctx, "finance.view")) {
    const n = await db.transaction.count({ where: { legalEntityId: ents, status: "PLANNED", recurrence: "NONE", date: { lt: parseDateOnly(today) } } });
    if (n) out.push({ id: "overdue-pay", level: "critical", title: `Просроченные плановые платежи: ${n}`, href: "/finance/calendar" });
  }
  return out;
}

export async function dashboardData(ctx: AuthCtx) {
  const today = todayMsk();
  const ents = { in: ctx.legalEntityIds };
  const [projects, tasks, outlets, suppliersCount] = await Promise.all([
    can(ctx, "opening.view")
      ? db.openingProject.findMany({ where: { legalEntityId: ents }, include: { items: { include: { category: true, payments: true } }, tasks: true, outlet: true }, orderBy: { createdAt: "asc" } })
      : Promise.resolve([]),
    can(ctx, "opening.view")
      ? db.projectTask.findMany({ where: { project: { legalEntityId: ents }, status: { not: "DONE" } }, include: { project: { select: { id: true, name: true } }, assignee: { select: { name: true } } }, orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }], take: 8 })
      : Promise.resolve([]),
    db.outlet.findMany({ where: { legalEntityId: ents } }),
    can(ctx, "suppliers.view") ? db.supplier.count({ where: { status: { not: "ARCHIVED" } } }) : Promise.resolve(null),
  ]);
  const projectSummaries = projects.map((p) => ({
    id: p.id,
    name: p.name,
    status: p.status,
    targetDate: p.targetDate?.toISOString().slice(0, 10) ?? null,
    outlet: p.outlet?.name ?? null,
    taskTotal: p.tasks.length,
    taskDone: p.tasks.filter((t) => t.status === "DONE").length,
    summary: budgetSummary(
      p.items.map((i) => ({
        id: i.id, name: i.name, categoryId: i.categoryId, categoryName: i.category.name, plannedKop: toKop(i.plannedKop),
        actualCostKop: i.actualCostKop === null ? null : toKop(i.actualCostKop), status: i.status,
        payments: i.payments.map((x) => ({ amountKop: toKop(x.amountKop), confirmed: x.confirmed })),
      })),
      p.budgetLimitKop === null ? null : toKop(p.budgetLimitKop),
    ),
  }));
  return { today, projects: projectSummaries, tasks: serialize(tasks), outlets: serialize(outlets), suppliersCount };
}
