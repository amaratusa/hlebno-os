/**
 * Коуч по должностям: карточки анализа сотрудников (продавец-бариста, пекарь, управляющий), задачи смены, нормы.
 * Числа считает код (src/lib/calc/role-coach.ts). Имена сотрудников видит только руководитель в «Мотивации».
 */
import { db } from "../db";
import { audit } from "../audit";
import { assertPerm, can, type AuthCtx } from "../auth/context";
import { assignedOutlet } from "../auth/outlet-scope";
import { badRequest, forbidden, notFound } from "../errors";
import { Budget, earningSettings } from "./earnings";
import type { Prisma } from "@/generated/prisma/client";
import { addDays, parseDateOnly, toDateOnly, todayMsk } from "@/lib/dates";
import { batchClean, boundReward } from "@/lib/calc/earnings";
import { isLate, lateMinutes, summarizeAttendance } from "@/lib/calc/attendance";
import { weekdaySeasonalAverage } from "@/lib/calc/forecast";
import { isDemo } from "../demo";
import {
  COACH_ROLES, COACH_ROLE_LABELS, ROLE_METRIC_DEFS, buildRoleCard, fmtMetric, isCoachRole, metricDef, metricsOfRole, resolveNorm, roleTaskDrafts, roleTaskProgress, tuneMinShifts, aggregate,
  type CoachRole, type DayObs, type RoleCard,
} from "@/lib/calc/role-coach";

const PERIOD_DAYS = 28;
const mskStart = (d: string) => new Date(`${d}T00:00:00+03:00`);
const mskDate = (d: Date) => todayMsk(d);

type ObsMap = Map<string, Map<string, DayObs>>;

function put(map: ObsMap, userId: string, date: string, key: string, num: number, den: number, n: number) {
  let byDate = map.get(userId);
  if (!byDate) { byDate = new Map(); map.set(userId, byDate); }
  let d = byDate.get(date);
  if (!d) { d = { date, m: {} }; byDate.set(date, d); }
  const cur = d.m[key] ?? [0, 0, 0];
  d.m[key] = [cur[0] + num, cur[1] + den, cur[2] + n];
}

const list = (map: ObsMap, userId: string) => [...(map.get(userId)?.values() ?? [])].sort((a, b) => a.date.localeCompare(b.date));

function shiftAtOutlet(outletId?: string): Prisma.ShiftWhereInput {
  return outletId ? { OR: [{ outletId }, { outletId: null, employee: { outletId } }] } : {};
}

/** Отметки прихода по сотрудникам (userId) за период: «вовремя» — 1 из 1, опоздание или пропуск — 0 из 1. */
async function attendanceObs(map: ObsMap, key: string, userIds: string[], from: string, to: string, asUser?: (u: string) => string, outletId?: string) {
  if (!userIds.length) return;
  const shifts = await db.shift.findMany({
    where: { employee: { userId: { in: userIds } }, ...shiftAtOutlet(outletId), date: { gte: parseDateOnly(from), lte: parseDateOnly(to) } },
    select: { date: true, startTime: true, status: true, checkInAt: true, employee: { select: { userId: true } } },
  });
  for (const s of shifts) {
    const date = toDateOnly(s.date)!;
    const uid = s.employee.userId!;
    if (s.status === "ABSENT") { put(map, asUser ? asUser(uid) : uid, date, key, 0, 1, 1); continue; }
    const m = lateMinutes(date, s.startTime, s.checkInAt);
    if (m === null) continue;
    put(map, asUser ? asUser(uid) : uid, date, key, isLate(m) ? 0 : 1, 1, 1);
  }
}

async function sellerObs(userIds: string[], from: string, to: string, outletId?: string): Promise<ObsMap> {
  const map: ObsMap = new Map();
  if (!userIds.length) return map;
  const stats = await db.cashierShiftStat.findMany({ where: { userId: { in: userIds }, ...(outletId ? { outletId } : {}), date: { gte: parseDateOnly(from), lte: parseDateOnly(to) } } });
  for (const s of stats) {
    const date = toDateOnly(s.date)!;
    const data = s.data as { q?: Record<string, { n: number; items: number; rev: number; gross: number; disc: number; ret: number; drinkN: number; attN: number }> };
    const qs = Object.values(data?.q ?? {});
    if (qs.length) {
      const t = qs.reduce((a, q) => ({ n: a.n + q.n, items: a.items + q.items, rev: a.rev + q.rev, gross: a.gross + q.gross, disc: a.disc + q.disc, ret: a.ret + q.ret, drinkN: a.drinkN + q.drinkN, attN: a.attN + q.attN }), { n: 0, items: 0, rev: 0, gross: 0, disc: 0, ret: 0, drinkN: 0, attN: 0 });
      put(map, s.userId, date, "seller.avg_check", t.rev / 100, t.n, t.n);
      put(map, s.userId, date, "seller.attach", t.attN, t.drinkN, t.drinkN);
      put(map, s.userId, date, "seller.items", t.items, t.n, t.n);
      put(map, s.userId, date, "seller.returns", t.ret, t.n, t.n);
      if (t.gross > 0) put(map, s.userId, date, "seller.discount", t.disc, t.gross, t.n);
    } else if (s.receipts > 0) {
      put(map, s.userId, date, "seller.avg_check", Number(s.revenueKop) / 100, s.receipts, s.receipts);
    }
  }
  const ratings = await db.posRating.findMany({ where: { cashierId: { in: userIds }, ...(outletId ? { outletId } : {}), createdAt: { gte: mskStart(from), lt: mskStart(addDays(to, 1)) } }, select: { cashierId: true, score: true, scale: true, createdAt: true } });
  for (const r of ratings) put(map, r.cashierId, mskDate(r.createdAt), "seller.rating", (r.score * 5) / Math.max(1, r.scale), 1, 1);
  await attendanceObs(map, "seller.on_time", userIds, from, to, undefined, outletId);
  return map;
}

async function bakerObs(userIds: string[], from: string, to: string, outletId?: string): Promise<ObsMap> {
  const map: ObsMap = new Map();
  if (!userIds.length) return map;
  const today = todayMsk();
  const tasks = await db.productionTask.findMany({ where: { assigneeId: { in: userIds }, ...(outletId ? { warehouse: { outletId } } : {}), status: { not: "CANCELLED" }, date: { gte: parseDateOnly(from), lte: parseDateOnly(to < today ? to : today) } } });
  for (const t of tasks) {
    const date = toDateOnly(t.date)!;
    const u = t.assigneeId!;
    if (t.status === "DONE") {
      const actual = t.actualQty ?? 0, defect = t.defectQty ?? 0;
      if (t.plannedQty > 0) put(map, u, date, "baker.plan", actual, t.plannedQty, 1);
      if (actual + defect > 0) put(map, u, date, "baker.defect", defect, actual + defect, 1);
      put(map, u, date, "baker.clean", batchClean(t) ? 1 : 0, 1, 1);
      const doneOn = t.completedAt ? mskDate(t.completedAt) : date;
      put(map, u, date, "baker.timely", doneOn <= date ? 1 : 0, 1, 1);
    } else if (date < today) {
      put(map, u, date, "baker.timely", 0, 1, 1);
      put(map, u, date, "baker.clean", 0, 1, 1);
    }
  }
  await attendanceObs(map, "baker.on_time", userIds, from, to, undefined, outletId);
  return map;
}

/** Управляющий: показатели его точки по дням. Ключ наблюдений — userId управляющего. */
async function managerObs(managers: { userId: string; outletId: string | null }[], from: string, to: string, scopedOutlet?: string): Promise<ObsMap> {
  const map: ObsMap = new Map();
  for (const mgr of managers) {
    if (!mgr.outletId) continue;
    const outletId = mgr.outletId;
    const histFrom = addDays(from, -56);
    const sales = await db.sale.findMany({ where: { outletId, soldAt: { gte: mskStart(histFrom), lt: mskStart(addDays(to, 1)) } }, select: { soldAt: true, totalKop: true, isReturn: true } });
    const rev = new Map<string, number>(), checks = new Map<string, number>();
    for (const s of sales) {
      const d = mskDate(s.soldAt);
      rev.set(d, (rev.get(d) ?? 0) + (s.isReturn ? -1 : 1) * Number(s.totalKop));
      if (!s.isReturn) checks.set(d, (checks.get(d) ?? 0) + 1);
    }
    const series = [...rev.entries()].map(([date, value]) => ({ date, value }));
    const acts = await db.writeOffAct.findMany({ where: { outletId, status: "POSTED", date: { gte: parseDateOnly(from), lte: parseDateOnly(to) } }, select: { date: true, totalCostKop: true } });
    const wo = new Map<string, number>();
    for (const a of acts) { const d = toDateOnly(a.date)!; wo.set(d, (wo.get(d) ?? 0) + Number(a.totalCostKop)); }
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const r = rev.get(d) ?? 0, c = checks.get(d) ?? 0;
      if (c > 0) put(map, mgr.userId, d, "manager.avg_check", r / 100, c, c);
      const f = weekdaySeasonalAverage(series, d, 8);
      if (r > 0 && f.samples >= 2 && f.forecast > 0) put(map, mgr.userId, d, "manager.revenue_plan", r, f.forecast, 1);
      if (r > 0) put(map, mgr.userId, d, "manager.writeoff", (wo.get(d) ?? 0) / 100, r / 100, 1);
    }
    const goals = await db.coachGoal.findMany({ where: { outletId, status: { in: ["ACHIEVED", "MISSED"] }, date: { gte: parseDateOnly(from), lte: parseDateOnly(to) } }, select: { date: true, status: true } });
    for (const g of goals) put(map, mgr.userId, toDateOnly(g.date)!, "manager.team_goals", g.status === "ACHIEVED" ? 1 : 0, 1, 1);
    const team = await db.employee.findMany({ where: { outletId, status: "ACTIVE", userId: { not: null, notIn: [mgr.userId] } }, select: { userId: true } });
    await attendanceObs(map, "manager.team_on_time", team.map((t) => t.userId!), from, to, () => mgr.userId, outletId);
  }
  await attendanceObs(map, "manager.on_time", managers.map((m) => m.userId), from, to, undefined, scopedOutlet);
  return map;
}

async function roleObs(role: CoachRole, users: { id: string; outletId: string | null }[], from: string, to: string, outletId?: string) {
  const ids = users.map((u) => u.id);
  if (role === "SELLER") return sellerObs(ids, from, to, outletId);
  if (role === "BAKER") return bakerObs(ids, from, to, outletId);
  return managerObs(users.map((u) => ({ userId: u.id, outletId: u.outletId })), from, to, outletId);
}

/** Все активные сотрудники должности в юрлице (с точкой из карточки сотрудника). */
async function roleUsers(role: CoachRole, legalEntityId: string, outletId?: string) {
  const rows = await db.user.findMany({
    where: { isActive: true, role, OR: [{ memberships: { some: { legalEntityId } } }, { memberships: { none: {} }, employee: { legalEntityId } }], ...(outletId ? { employee: { outletId, legalEntityId } } : {}) },
    select: { id: true, name: true, role: true, employee: { select: { outletId: true, position: true, status: true } } },
    orderBy: { name: "asc" },
  });
  return rows.filter((u) => !u.employee || u.employee.status === "ACTIVE").map((u) => ({ id: u.id, name: u.name, role: u.role as CoachRole, outletId: u.employee?.outletId ?? null, position: u.employee?.position ?? null }));
}

type Settings = Awaited<ReturnType<typeof earningSettings>>;
const manualNorms = (s: Settings) => ((s.roleNorms ?? {}) as Record<string, number | null>);

interface RoleData { obs: ObsMap; users: Awaited<ReturnType<typeof roleUsers>>; shifts: number }

async function loadRole(role: CoachRole, legalEntityId: string, from: string, to: string, outletId?: string): Promise<RoleData> {
  const users = await roleUsers(role, legalEntityId, outletId);
  const obs = await roleObs(role, users, from, to, outletId);
  let shifts = 0;
  for (const m of obs.values()) shifts += m.size;
  return { obs, users, shifts };
}

function cardFor(role: CoachRole, userId: string, d: RoleData, s: Settings, from: string, to: string): RoleCard {
  const own = list(d.obs, userId);
  const peers = d.users.filter((u) => u.id !== userId).flatMap((u) => list(d.obs, u.id));
  return buildRoleCard({
    role, own, peers, roleShifts: d.shifts, peerShifts: peers.length, periodFrom: from, periodTo: to,
    manual: manualNorms(s), autoTune: s.roleAutoTune, peerMinShifts: s.peerMinShifts,
  });
}

async function attendanceOf(userId: string, from: string, to: string, outletId?: string) {
  const shifts = await db.shift.findMany({ where: { employee: { userId }, ...shiftAtOutlet(outletId), date: { gte: parseDateOnly(from), lte: parseDateOnly(to) } }, orderBy: { date: "asc" } });
  const rows = shifts.map((s) => ({ date: toDateOnly(s.date)!, startTime: s.startTime, endTime: s.endTime, status: s.status, checkInAt: s.checkInAt, checkOutAt: s.checkOutAt, source: s.checkInSource }));
  const today = todayMsk();
  return {
    summary: summarizeAttendance(rows, today),
    recent: rows.filter((r) => r.date <= today).slice(-10).reverse().map((r) => ({ ...r, lateMin: lateMinutes(r.date, r.startTime, r.checkInAt), demo: r.source === "DEMO" })),
  };
}

// ───────────── Задачи смены по должности ─────────────

const TASK_ROLES: CoachRole[] = ["BAKER", "OUTLET_MANAGER"];

async function hasShiftToday(userId: string, today: string, outletId?: string) {
  return !!(await db.shift.findFirst({ where: { employee: { userId }, ...shiftAtOutlet(outletId), date: parseDateOnly(today), status: { not: "ABSENT" } }, select: { id: true } }));
}

async function ensureRoleTasks(legalEntityId: string, user: { id: string; role: CoachRole; outletId: string | null }, card: RoleCard, s: Settings, today: string) {
  if (!TASK_ROLES.includes(user.role) || !s.roleTasksEnabled || !s.coachEnabled) return;
  const exists = await db.roleCoachTask.count({ where: { userId: user.id, date: parseDateOnly(today) } });
  if (exists || !(await hasShiftToday(user.id, today, user.outletId ?? undefined))) return;
  const reward = boundReward(Number(s.goalRewardKop), Number(s.minBonusKop), Number(s.maxBonusKop));
  const drafts = roleTaskDrafts(card, { max: Math.min(3, Math.max(1, s.goalsPerShift)), rewardKop: reward });
  if (!drafts.length) return;
  await db.roleCoachTask.createMany({
    data: drafts.map((d) => ({ legalEntityId, outletId: user.outletId, userId: user.id, role: user.role, date: parseDateOnly(today), metric: d.metric, title: d.title, target: d.target, rewardKop: BigInt(d.rewardKop), reason: d.reason, demo: isDemo() })),
    skipDuplicates: true,
  });
}

/** Закрыть задачи прошедших дней: статус и подтверждённое начисление записываются вместе. */
export async function settleRoleTasks(legalEntityId: string, outletId?: string) {
  const today = todayMsk();
  const stale = await db.roleCoachTask.findMany({
    where: { legalEntityId, ...(outletId ? { outletId } : {}), status: "ACTIVE", date: { lt: parseDateOnly(today) } },
    orderBy: [{ date: "asc" }, { id: "asc" }],
    take: 100,
  });
  if (!stale.length) return 0;
  // Показатели считаем до транзакции, чтобы не держать блокировку во время тяжёлых запросов.
  const work: { task: (typeof stale)[number]; date: string; progress: ReturnType<typeof roleTaskProgress> }[] = [];
  for (const task of stale) {
    const date = toDateOnly(task.date)!;
    const obs = await roleObs(task.role as CoachRole, [{ id: task.userId, outletId: task.outletId }], date, date, task.outletId ?? undefined);
    work.push({ task, date, progress: roleTaskProgress(task.metric, task.target, list(obs, task.userId)[0] ?? null) });
  }
  const settings = await earningSettings(legalEntityId);
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('hlebno.role-coach.settle'), hashtext(${legalEntityId}))`;
    const months = [...new Set(work.map(({ date }) => date.slice(0, 7)))];
    const budget = await Budget.load(settings, months, tx);
    let count = 0;
    for (const { task, date, progress } of work) {
      const updated = await tx.roleCoachTask.updateMany({
        where: { id: task.id, status: "ACTIVE", updatedAt: task.updatedAt },
        data: { status: progress.done ? "ACHIEVED" : "MISSED", progress: progress as Prisma.InputJsonValue },
      });
      if (!updated.count) continue;

      if (progress.done && task.rewardKop > 0) {
        const key = `role-task:${task.id}`;
        if (!(await tx.earningEntry.findUnique({ where: { key }, select: { id: true } }))) {
          const month = date.slice(0, 7);
          const cut = budget.take(month, task.outletId, Number(task.rewardKop));
          if (cut.amount > 0) await tx.earningEntry.create({ data: {
            key, legalEntityId, outletId: task.outletId, userId: task.userId, month, date: task.date,
            kind: "GOAL", amountKop: BigInt(cut.amount), title: `Задача смены: ${task.title}`,
            sourceType: "role-task", sourceId: task.id, note: cut.capped ? "Урезано: исчерпан месячный бюджет бонусов" : null,
            decidedAt: new Date(), demo: task.demo,
          } });
        }
      }
      count++;
    }
    return count;
  });
}

/** При сбое карточка доступна; следующий запуск повторит расчёт оставшихся ACTIVE. */
async function settleRoleTasksOnRead(legalEntityId: string, outletId?: string) {
  try { await settleRoleTasks(legalEntityId, outletId); } catch { console.warn("[role-coach] Начисление не завершилось; задачи остались для повтора"); }
}

async function tasksView(user: { id: string; role: CoachRole; outletId: string | null }, today: string, outletId?: string) {
  const rows = await db.roleCoachTask.findMany({ where: { userId: user.id, ...(outletId ? { outletId } : {}), date: { gte: parseDateOnly(addDays(today, -6)) }, status: { not: "DISABLED" } }, orderBy: [{ date: "desc" }, { createdAt: "asc" }] });
  const live = rows.some((r) => toDateOnly(r.date) === today) ? list(await roleObs(user.role, [user], today, today, outletId), user.id)[0] ?? null : null;
  return rows.map((r) => {
    const date = toDateOnly(r.date)!;
    const def = metricDef(r.metric);
    const prog = date === today ? roleTaskProgress(r.metric, r.target, live) : (r.progress as { label?: string; done?: boolean } | null);
    return { id: r.id, date, title: r.title, metric: r.metric, unit: def?.unit ?? "num", target: r.target, targetLabel: def ? fmtMetric(def.unit, r.target) : String(r.target), rewardKop: Number(r.rewardKop), status: r.status, reason: r.reason, progressLabel: prog?.label ?? null, doneNow: !!prog?.done, demo: r.demo };
  });
}

// ───────────── Публичные функции ─────────────

async function entityOf(ctx: AuthCtx, userId: string) {
  const m = await db.userLegalEntity.findFirst({ where: { userId, legalEntityId: { in: ctx.legalEntityIds } } });
  const le = m?.legalEntityId ?? ctx.legalEntityIds[0];
  if (!le) throw forbidden("Нет доступа к юрлицу");
  return le;
}

async function cardPayload(legalEntityId: string, user: { id: string; name: string; role: CoachRole; outletId: string | null; position: string | null }, opts: { withName: boolean; createTasks: boolean; outletId?: string }) {
  const today = todayMsk();
  const from = addDays(today, -(PERIOD_DAYS - 1));
  const s = await earningSettings(legalEntityId);
  await settleRoleTasksOnRead(legalEntityId, opts.outletId);
  const d = await loadRole(user.role, legalEntityId, from, today, opts.outletId);
  if (!d.users.some((u) => u.id === user.id)) d.users.push({ ...user });
  const card = cardFor(user.role, user.id, d, s, from, today);
  if (opts.createTasks) await ensureRoleTasks(legalEntityId, user, card, s, today);
  return {
    user: { id: user.id, name: opts.withName ? user.name : null, role: user.role, roleLabel: COACH_ROLE_LABELS[user.role], position: user.position },
    card,
    tasks: TASK_ROLES.includes(user.role) ? await tasksView(user, today, opts.outletId) : null,
    sellerGoalsHint: user.role === "SELLER" ? "Цели смены продавца ставит кассовый коуч: они на кассе и выше на этой странице." : null,
    attendance: await attendanceOf(user.id, from, today, opts.outletId),
    textMode: "system" as const,
  };
}

/** Своя карточка (раздел «Мой заработок»). */
export async function myCoachCard(ctx: AuthCtx) {
  assertPerm(ctx, "earnings.own");
  if (!isCoachRole(ctx.user.role)) return { supported: false as const, roleLabel: null, roles: COACH_ROLES.map((r) => COACH_ROLE_LABELS[r]) };
  const assigned = await assignedOutlet(ctx);
  const fixed = ctx.posSessionOutletId ?? ctx.terminal?.outletId;
  if (assigned && fixed && fixed !== assigned.id) throw forbidden("Доступна только назначенная точка");
  const legalEntityId = assigned?.legalEntityId ?? await entityOf(ctx, ctx.user.id);
  const emp = await db.employee.findUnique({ where: { userId: ctx.user.id }, select: { outletId: true, position: true } });
  const payload = await cardPayload(legalEntityId, { id: ctx.user.id, name: ctx.user.name, role: ctx.user.role as CoachRole, outletId: assigned?.id ?? fixed ?? emp?.outletId ?? null, position: emp?.position ?? null }, { withName: true, createTasks: true, outletId: assigned?.id ?? fixed ?? undefined });
  return { supported: true as const, ...payload };
}

async function teamScope(ctx: AuthCtx) {
  assertPerm(ctx, "earnings.manage");
  const point = await assignedOutlet(ctx);
  const fixed = ctx.posSessionOutletId ?? ctx.terminal?.outletId;
  if (point && fixed && fixed !== point.id) throw forbidden("Доступна только назначенная точка");
  const legalEntityId = point?.legalEntityId ?? ctx.legalEntityIds[0];
  if (!legalEntityId) throw forbidden("Нет доступа к юрлицу");
  return { legalEntityId, outletId: point?.id ?? fixed ?? undefined };
}

/** Карточка сотрудника для руководителя (с именем). Управляющий — только своя точка. */
export async function teamMemberCard(ctx: AuthCtx, userId: string) {
  const scope = await teamScope(ctx);
  const u = await db.user.findFirst({ where: {
    id: userId,
    OR: [{ memberships: { some: { legalEntityId: scope.legalEntityId } } }, { memberships: { none: {} }, employee: { legalEntityId: scope.legalEntityId } }],
  }, select: { id: true, name: true, role: true, isActive: true, employee: { select: { outletId: true, position: true } } } });
  if (!u || !u.isActive || !isCoachRole(u.role)) throw notFound("Сотрудник не найден или его должность пока не в коуче");
  if (scope.outletId && u.employee?.outletId !== scope.outletId) throw forbidden("Доступна только назначенная точка");
  return cardPayload(scope.legalEntityId, { id: u.id, name: u.name, role: u.role as CoachRole, outletId: u.employee?.outletId ?? null, position: u.employee?.position ?? null }, { withName: true, createTasks: true, outletId: scope.outletId });
}

/** Список команды по должностям: краткий итог карточки каждого (для «Мотивации»). */
export async function teamCoach(ctx: AuthCtx) {
  const scope = await teamScope(ctx);
  const today = todayMsk();
  const from = addDays(today, -(PERIOD_DAYS - 1));
  const s = await earningSettings(scope.legalEntityId);
  await settleRoleTasksOnRead(scope.legalEntityId, scope.outletId);
  const roles = [];
  for (const role of COACH_ROLES) {
    const d = await loadRole(role, scope.legalEntityId, from, today, scope.outletId);
    const people = [];
    for (const u of d.users.filter((x) => !scope.outletId || x.outletId === scope.outletId)) {
      const card = cardFor(role, u.id, d, s, from, today);
      await ensureRoleTasks(scope.legalEntityId, u, card, s, today);
      const att = summarizeAttendance((await db.shift.findMany({ where: { employee: { userId: u.id }, ...shiftAtOutlet(scope.outletId), date: { gte: parseDateOnly(from), lte: parseDateOnly(today) } } })).map((x) => ({ date: toDateOnly(x.date)!, startTime: x.startTime, status: x.status, checkInAt: x.checkInAt })), today);
      const tasks = TASK_ROLES.includes(role) ? await db.roleCoachTask.findMany({ where: { userId: u.id, ...(scope.outletId ? { outletId: scope.outletId } : {}), date: parseDateOnly(today) } }) : [];
      people.push({
        id: u.id, name: u.name, position: u.position, shifts: card.shifts,
        below: card.metrics.filter((m) => m.status === "below").length,
        good: card.metrics.filter((m) => m.status === "good").length,
        focus: card.focus?.label ?? null,
        weakness: card.weaknesses[0] ?? null,
        strength: card.strengths[0] ?? null,
        attendance: att,
        tasksToday: tasks.length,
      });
    }
    roles.push({ role, label: COACH_ROLE_LABELS[role], shifts: d.shifts, peerMin: s.peerMinShifts, people });
  }
  return { roles, periodFrom: from, periodTo: today, outletScoped: !!scope.outletId };
}

/** Нормы по должностям: стартовые, подстроенные по фактам и заданные руководителем. */
export async function roleNorms(ctx: AuthCtx) {
  const scope = await teamScope(ctx);
  const today = todayMsk();
  const from = addDays(today, -(PERIOD_DAYS - 1));
  const s = await earningSettings(scope.legalEntityId);
  const manual = manualNorms(s);
  const out = [];
  for (const role of COACH_ROLES) {
    const d = await loadRole(role, scope.legalEntityId, from, today, scope.outletId);
    const team = d.users.flatMap((u) => list(d.obs, u.id));
    out.push({
      role, label: COACH_ROLE_LABELS[role], shifts: d.shifts,
      metrics: metricsOfRole(role).map((def) => {
        const n = resolveNorm(def, { manual: manual[def.key], autoTune: s.roleAutoTune, team: aggregate(def, team), teamShifts: d.shifts, tuneMinShifts: tuneMinShifts(s.peerMinShifts), teamPeople: d.users.filter((u) => list(d.obs, u.id).length > 0).length });
        return { key: def.key, label: def.label, unit: def.unit, down: def.down, start: def.start, tuned: n.tuned, manual: manual[def.key] ?? null, value: n.value, source: n.source, note: n.note, valueLabel: fmtMetric(def.unit, n.value), startLabel: fmtMetric(def.unit, def.start), tunedLabel: n.tuned === null ? null : fmtMetric(def.unit, n.tuned) };
      }),
    });
  }
  return { roles: out, autoTune: s.roleAutoTune, peerMinShifts: s.peerMinShifts, tuneMinShifts: tuneMinShifts(s.peerMinShifts), roleTasksEnabled: s.roleTasksEnabled, canEdit: !scope.outletId };
}

export async function updateRoleNorms(ctx: AuthCtx, input: { norms?: Record<string, number | null>; autoTune?: boolean; peerMinShifts?: number; roleTasksEnabled?: boolean }) {
  const scope = await teamScope(ctx);
  if (scope.outletId) throw forbidden("Нормы по должностям меняет руководство компании");
  const s = await earningSettings(scope.legalEntityId);
  const next = { ...manualNorms(s) };
  for (const [k, v] of Object.entries(input.norms ?? {})) {
    const def = ROLE_METRIC_DEFS.find((m) => m.key === k);
    if (!def) throw badRequest(`Неизвестный показатель: ${k}`);
    if (v === null) delete next[k];
    else {
      if (!Number.isFinite(v) || v < 0 || (def.unit === "pct" && v > 1000) || (def.unit === "score" && v > 5)) throw badRequest(`Недопустимое значение для «${def.label}»`);
      next[k] = v;
    }
  }
  await db.earningSettings.update({
    where: { id: s.id },
    data: { roleNorms: next as never, ...(input.autoTune === undefined ? {} : { roleAutoTune: input.autoTune }), ...(input.peerMinShifts === undefined ? {} : { peerMinShifts: input.peerMinShifts }), ...(input.roleTasksEnabled === undefined ? {} : { roleTasksEnabled: input.roleTasksEnabled }), updatedById: ctx.user.id },
  });
  await audit(ctx, "coach.norms", "earningSettings", s.id, { summary: `Нормы по должностям: ${Object.keys(input.norms ?? {}).length} изм.` });
  return roleNorms(ctx);
}

// ───────────── Для аналитика: обезличенные агрегаты ─────────────

/** Сколько сотрудников каждой должности ниже нормы по главным показателям — без имён (для общего аналитика). */
export async function coachTeamAggregate(ctx: AuthCtx) {
  if (!can(ctx, "earnings.manage")) return null;
  const t = await teamCoach(ctx);
  return t.roles.map((r) => ({
    role: r.label,
    people: r.people.length,
    belowAny: r.people.filter((p) => p.below > 0).length,
    late: r.people.reduce((a, p) => a + p.attendance.late, 0),
    counted: r.people.reduce((a, p) => a + p.attendance.counted, 0),
    focus: [...new Set(r.people.map((p) => p.focus).filter(Boolean))].slice(0, 3) as string[],
  }));
}
