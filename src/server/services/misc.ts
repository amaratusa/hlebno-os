import { assignedOutlet } from "../auth/outlet-scope";
import { db } from "../db";
import { assertPerm, can, type AuthCtx } from "../auth/context";
import { serialize } from "./common";
import { budgetSummary, warningText } from "@/lib/calc/budget";
import { formatRub, toKop } from "@/lib/money";
import { todayMsk, addDays, parseDateOnly } from "@/lib/dates";
import type { Prisma } from "@/generated/prisma/client";
import { criticalStock } from "./ops/insights";
import { searchForGlobal, unreadSummary } from "./messenger";

export interface SearchResult { type: string; id: string; title: string; subtitle?: string; href: string }

/** Глобальный поиск: возвращает только объекты, к которым у пользователя есть доступ. */
export async function search(ctx: AuthCtx, q: string): Promise<SearchResult[]> {
  assertPerm(ctx, "dashboard.view");
  const term = q.trim();
  if (term.length < 2) return [];
  const contains = { contains: term, mode: "insensitive" as const };
  const out: SearchResult[] = [];
  const point = await assignedOutlet(ctx);
  const ents = { in: ctx.legalEntityIds };
  if (can(ctx, "opening.view")) {
    const [projects, items] = await Promise.all([
      db.openingProject.findMany({ where: { legalEntityId: ents, outletId: point?.id, OR: [{ name: contains }, { address: contains }, { city: contains }] }, take: 5 }),
      db.budgetItem.findMany({ where: { project: { legalEntityId: ents, outletId: point?.id }, OR: [{ name: contains }, { comment: contains }] }, include: { project: true }, take: 8 }),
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
    const t = await db.transaction.findMany({ where: { legalEntityId: ents, outletId: point?.id, OR: [{ description: contains }, { counterparty: contains }] }, orderBy: { date: "desc" }, take: 8 });
    out.push(...t.map((x) => ({ type: "Операция", id: x.id, title: x.description, subtitle: `${x.date.toISOString().slice(0, 10)} · ${formatRub(toKop(x.amountKop))}`, href: `/finance?q=${encodeURIComponent(x.description)}` })));
  }
  const [products, items, recipes, customers, employees, documents, tasks] = await Promise.all([
    can(ctx, "assortment.view") ? db.product.findMany({ where: { OR: [{ name: contains }, { sku: contains }, { prevSku: contains }, { pluCode: contains }] }, take: 6 }) : [],
    can(ctx, "warehouse.view") || can(ctx, "purchasing.view") ? db.stockItem.findMany({ where: { OR: [{ name: contains }, { sku: contains }] }, take: 6 }) : [],
    can(ctx, "recipes.view") ? db.recipe.findMany({ where: { name: contains }, take: 5 }) : [],
    can(ctx, "customers.view") ? db.customer.findMany({ where: { OR: [{ name: contains }, { phone: contains }, { email: contains }] }, take: 5 }) : [],
    can(ctx, "staff.view") ? db.employee.findMany({ where: { legalEntityId: ents, outletId: point?.id, OR: [{ fullName: contains }, { phone: contains }] }, take: 5 }) : [],
    can(ctx, "documents.view") ? db.document.findMany({ where: { OR: [{ legalEntityId: ents }, { legalEntityId: null }], AND: [{ OR: [{ title: contains }, { number: contains }] }] }, take: 5 }) : [],
    can(ctx, "tasks.view") ? db.workTask.findMany({ where: { title: contains, outletId: point?.id, ...(can(ctx, "tasks.edit") ? {} : { assigneeId: ctx.user.id }) }, take: 5 }) : [],
  ]);
  out.push(...products.map((x) => ({ type: "Товар", id: x.id, title: x.name, subtitle: x.sku ?? undefined, href: `/assortment/${x.id}` })));
  out.push(...items.map((x) => ({ type: "Номенклатура склада", id: x.id, title: x.name, subtitle: x.sku ?? undefined, href: `/warehouse/items?q=${encodeURIComponent(x.name)}` })));
  out.push(...recipes.map((x) => ({ type: "Техкарта", id: x.id, title: x.name, href: `/recipes/${x.id}` })));
  out.push(...customers.map((x) => ({ type: "Клиент", id: x.id, title: x.name, subtitle: x.phone ?? undefined, href: `/customers?q=${encodeURIComponent(x.name)}` })));
  out.push(...employees.map((x) => ({ type: "Сотрудник", id: x.id, title: x.fullName, href: `/staff?q=${encodeURIComponent(x.fullName)}` })));
  out.push(...documents.map((x) => ({ type: "Документ", id: x.id, title: x.title, subtitle: x.number ?? undefined, href: `/documents/${x.id}` })));
  out.push(...tasks.map((x) => ({ type: "Задача", id: x.id, title: x.title, href: `/tasks?q=${encodeURIComponent(x.title)}` })));
  const num = /^\d{1,9}$/.test(term.replace(/^№\s*/, "")) ? Number(term.replace(/^№\s*/, "")) : null;
  if (num !== null && can(ctx, "orders.view")) {
    const o = await db.order.findMany({ where: { deliverySimulation: false, legalEntityId: ents, outletId: point?.id, number: num }, include: { customer: { select: { name: true } } }, take: 3 });
    out.push(...o.map((x) => ({ type: "Заказ", id: x.id, title: `Заказ №${x.number}`, subtitle: x.customer?.name, href: `/orders/${x.id}` })));
  }
  if (num !== null && can(ctx, "purchasing.view")) {
    const o = await db.purchaseOrder.findMany({ where: { legalEntityId: ents, warehouse: point ? { outletId: point.id } : undefined, number: num }, include: { supplier: { select: { name: true } } }, take: 3 });
    out.push(...o.map((x) => ({ type: "Заявка поставщику", id: x.id, title: `Заявка №${x.number}`, subtitle: x.supplier?.name, href: `/purchasing/${x.id}` })));
  }
  for (const m of await searchForGlobal(ctx, term)) {
    out.push({ type: "Сообщение", id: m.id, title: m.snippet, subtitle: `${m.conversationTitle}${m.author ? ` · ${m.author}` : ""}`, href: `/messenger?c=${m.conversationId}&m=${m.id}` });
  }
  if (can(ctx, "users.manage")) {
    const u = await db.user.findMany({ where: { OR: [{ name: contains }, { email: contains }] }, take: 5 });
    out.push(...u.map((x) => ({ type: "Пользователь", id: x.id, title: x.name, subtitle: x.email, href: `/settings/users` })));
  }
  return out;
}

export async function listAudit(ctx: AuthCtx, q: { entityType?: string; userId?: string; action?: string; cursor?: string; limit?: number }) {
  assertPerm(ctx, "audit.view");
  const visible = ["session", "user"];
  if (can(ctx, "finance.view")) visible.push("transaction", "account", "finance_category", "import_batch");
  if (can(ctx, "opening.view") && can(ctx, "finance.view")) visible.push("project", "budget_item", "budget_payment");
  if (can(ctx, "investments.view")) visible.push("participant", "repayment");
  if (can(ctx, "staff.pay") && can(ctx, "earnings.manage")) visible.push("earnings", "work-tasks");
  const where: Prisma.AuditLogWhereInput = {};
  if (ctx.user.role !== "OWNER") where.AND = [{ entityType: { in: visible } }];
  if (q.entityType) where.entityType = q.entityType;
  if (q.userId) where.userId = q.userId;
  if (q.action) where.action = { contains: q.action };
  const limit = Math.min(q.limit ?? 100, 500);
  const rows = await db.auditLog.findMany({
    where,
    select: { id: true, createdAt: true, userId: true, action: true, entityType: true, entityId: true, user: { select: { id: true, name: true } } },
    orderBy: { createdAt: "desc" },
    take: limit + 1,
    ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
  });
  const hasMore = rows.length > limit;
  return { rows: serialize(rows.slice(0, limit).map((row) => ({ ...row, summary: null, before: null, after: null, ip: null }))), nextCursor: hasMore ? rows[limit - 1].id : null };
}

export interface Notice { id: string; level: "critical" | "warning" | "info"; title: string; detail?: string; href?: string }

/** Уведомления вычисляются из сохранённых данных: превышения бюджета, просрочки, согласования, безопасность. */
export async function notifications(ctx: AuthCtx): Promise<Notice[]> {
  const out: Notice[] = [];
  const today = todayMsk();
  const point = await assignedOutlet(ctx);
  const ents = { in: ctx.legalEntityIds };
  if (can(ctx, "opening.view")) {
    const projects = await db.openingProject.findMany({
      where: { legalEntityId: ents, outletId: point?.id, status: { in: ["DRAFT", "ACTIVE", "ON_HOLD"] } },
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
    const n = await db.transaction.count({ where: { legalEntityId: ents, outletId: point?.id, status: "PENDING_APPROVAL" } });
    if (n) out.push({ id: "approve", level: "info", title: `Ожидают согласования: ${n}`, href: "/finance?status=PENDING_APPROVAL" });
  }
  if (can(ctx, "finance.view")) {
    const n = await db.transaction.count({ where: { legalEntityId: ents, outletId: point?.id, status: "PLANNED", recurrence: "NONE", date: { lt: parseDateOnly(today) } } });
    if (n) out.push({ id: "overdue-pay", level: "critical", title: `Просроченные плановые платежи: ${n}`, href: "/finance/calendar" });
  }
  const todayD = parseDateOnly(today);
  const in30 = parseDateOnly(addDays(today, 30));
  if (can(ctx, "warehouse.view") || can(ctx, "purchasing.view")) {
    const crit = await criticalStock(ctx);
    if (crit.length) out.push({ id: "crit-stock", level: "critical", title: `Ниже минимального остатка: ${crit.length}`, detail: crit.slice(0, 4).map((c) => c.name).join(", "), href: "/purchasing/recommendations" });
    const exp = await db.stockMovement.count({ where: { legalEntityId: ents, warehouse: point ? { outletId: point.id } : undefined, type: { in: ["RECEIPT", "PRODUCTION_IN"] }, expiryDate: { gte: todayD, lte: parseDateOnly(addDays(today, 3)) } } });
    if (exp) out.push({ id: "exp-batches", level: "warning", title: `Партии с истекающим сроком (3 дня): ${exp}`, detail: "Проверьте остатки и спишите просроченное", href: "/warehouse" });
  }
  if (can(ctx, "orders.view")) {
    const n = await db.order.count({ where: { deliverySimulation: false, legalEntityId: ents, outletId: point?.id, status: "NEW" } });
    if (n) out.push({ id: "new-orders", level: "info", title: `Новые заказы: ${n}`, detail: "Ожидают подтверждения", href: "/orders" });
  }
  if (can(ctx, "documents.view")) {
    const n = await db.document.count({ where: { OR: [{ legalEntityId: ents }, { legalEntityId: null }], status: { not: "ARCHIVED" }, validUntil: { not: null, lte: in30 } } });
    if (n) out.push({ id: "docs-exp", level: "warning", title: `Документы истекают в течение 30 дней или просрочены: ${n}`, href: "/documents" });
  }
  if (can(ctx, "staff.view")) {
    const n = await db.employee.count({ where: { legalEntityId: ents, outletId: point?.id, status: { not: "FIRED" }, medicalBookUntil: { not: null, lte: in30 } } });
    if (n) out.push({ id: "med-books", level: "warning", title: `Медкнижки: истекают или просрочены у ${n} сотр.`, href: "/staff" });
  }
  if (can(ctx, "tasks.view")) {
    const n = await db.workTask.count({ where: { assigneeId: ctx.user.id, outletId: point?.id, status: { not: "DONE" }, dueDate: { lt: todayD } } });
    if (n) out.push({ id: "my-overdue", level: "warning", title: `Ваши просроченные задачи: ${n}`, href: "/tasks" });
  }
  if (can(ctx, "messenger.use")) {
    const u = await unreadSummary(ctx);
    if (u.announcements) out.push({ id: "chat-announcements", level: "warning", title: `Новые объявления: ${u.announcements}`, detail: "Канал «Объявления» в мессенджере", href: "/messenger?c=announcements" });
    const rest = u.total - u.announcements;
    if (rest > 0) out.push({ id: "chat-unread", level: "info", title: `Непрочитанные сообщения: ${rest}`, detail: `Чатов с новыми сообщениями: ${u.conversations - (u.announcements ? 1 : 0)}`, href: "/messenger" });
  }
  return out;
}

export async function dashboardData(ctx: AuthCtx) {
  const today = todayMsk();
  const point = await assignedOutlet(ctx);
  const ents = { in: ctx.legalEntityIds };
  const [projects, tasks, outlets, suppliersCount] = await Promise.all([
    can(ctx, "opening.view")
      ? db.openingProject.findMany({ where: { legalEntityId: ents, outletId: point?.id }, include: { items: { include: { category: true, payments: true } }, tasks: true, outlet: true }, orderBy: { createdAt: "asc" } })
      : Promise.resolve([]),
    can(ctx, "opening.view")
      ? db.projectTask.findMany({ where: { project: { legalEntityId: ents, outletId: point?.id }, status: { not: "DONE" } }, include: { project: { select: { id: true, name: true } }, assignee: { select: { name: true } } }, orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }], take: 8 })
      : Promise.resolve([]),
    db.outlet.findMany({ where: { legalEntityId: ents, id: point?.id } }),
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
