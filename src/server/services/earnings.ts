import { createHash, randomUUID } from "node:crypto";
import { after } from "next/server";
import { assertFreshFactor } from "../auth/privileged-policy";
import { db } from "../db";
import { audit } from "../audit";
import { assertPerm, can, type AuthCtx } from "../auth/context";
import { assignedOutlet, assertOutlet } from "../auth/outlet-scope";
import { resolvePermissions } from "../auth/permissions";
import type { RoleCode } from "@/lib/labels";
import { badRequest, conflict, forbidden, notFound } from "../errors";
import { isDemo } from "../demo";
import { aiChat, aiConfigured, isAiQuotaError, recordAiUsage } from "../integrations/others";
import { getSetting } from "./settings";
import { serialize } from "./common";
import type { Prisma } from "@/generated/prisma/client";
import type { z } from "zod";
import type { adjustmentSchema, coachGoalPatchSchema, earningProfileSchema, earningSettingsSchema } from "@/lib/schemas-earnings";
import { addDays, endOfMonth, parseDateOnly, startOfMonth, toDateOnly, todayMsk } from "@/lib/dates";
import { formatRub } from "@/lib/money";
import {
  aggregateReceipts, batchClean, boundReward, buildProfile, capToBudget, computeNorm, deliveryOnTime, emptyShiftData, forecastMonth,
  generateGoals, goalPayout, goalProgress, metricsForRole, normBonus, profileText, readableCoachFacts, recapText, recapTip, ROLE_METRICS, stocktakeClean, uniqueLiveGoals,
  weekday,
  type GoalDraft, type GoalKind, type GoalParams, type Profile, type RecapFacts, type ShiftData, type ShiftStat,
} from "@/lib/calc/earnings";
import {
  formatSpot, SPOT_META, SPOT_WINDOW_ADV, spotGoalDraft, spotKey, spotValue, weakSpotCandidates, type SpotCandidate, type SpotMetric,
} from "@/lib/calc/weakspots";
import { composeGoals, planExpirySync, ruDate, savedSummary, type ExpiryPlanItem, type LiveGoalRow, type MarkdownSuggestion } from "@/lib/calc/expiry";
import { outletExpiry, type OutletExpiry } from "./coach-expiry";
import { resolveFocus, type SpotRow } from "./coach-spots";

/** Роли без «Моего заработка»: собственники. */
export const NO_EARNINGS_ROLES = ["OWNER", "CEO"];
const BONUS_KINDS = ["NORM", "NORM_TIER", "GOAL", "TASK", "METRIC"] as const;
type BonusKind = (typeof BONUS_KINDS)[number];

const monthOf = (date: string) => date.slice(0, 7);
const daysIn = (month: string) => Number(endOfMonth(`${month}-01`).slice(8, 10));
const dayRange = (date: string) => { const from = new Date(`${date}T00:00:00+03:00`); return { from, to: new Date(from.getTime() + 86_400_000) }; };
const num = (v: bigint | number | null | undefined) => (v === null || v === undefined ? 0 : Number(v));

// ───────────── Настройки и условия оплаты ─────────────

export async function earningSettings(legalEntityId: string) {
  return db.earningSettings.upsert({ where: { legalEntityId }, create: { legalEntityId }, update: {} });
}
type SettingsRow = Awaited<ReturnType<typeof earningSettings>>;

function metricReward(s: SettingsRow, key: string): { enabled: boolean; rewardKop: number } {
  const list = (s.metricRewards as { key: string; rewardKop: number; enabled: boolean }[] | null) ?? [];
  const m = list.find((x) => x.key === key);
  const def = ROLE_METRICS.find((x) => x.key === key);
  return { enabled: m ? m.enabled : !!def?.auto, rewardKop: m ? m.rewardKop : def?.defaultRewardKop ?? 0 };
}

async function userEntity(userId: string, fallback: string[]): Promise<string> {
  const m = await db.userLegalEntity.findFirst({ where: { userId }, orderBy: { legalEntityId: "asc" } });
  if (m) return m.legalEntityId;
  if (fallback[0]) return fallback[0];
  const e = await db.legalEntity.findFirst({ orderBy: { createdAt: "asc" } });
  if (!e) throw notFound("Юрлицо не найдено");
  return e.id;
}

/** Условия оплаты: создаются по карточке сотрудника (ставка, тип оплаты) при первом обращении. */
async function ensureProfiles(legalEntityId: string, userIds: string[]) {
  const have = new Set((await db.earningProfile.findMany({ where: { userId: { in: userIds } }, select: { userId: true } })).map((p) => p.userId));
  const missing = userIds.filter((id) => !have.has(id));
  if (missing.length) {
    const emps = await db.employee.findMany({ where: { userId: { in: missing } } });
    const byUser = new Map(emps.map((e) => [e.userId!, e]));
    await db.earningProfile.createMany({
      data: missing.map((userId) => {
        const e = byUser.get(userId);
        const rate = e?.rateKop == null ? 0 : Number(e.rateKop);
        return {
          userId, legalEntityId, outletId: e?.outletId ?? null,
          payMode: e?.payType === "MONTHLY" ? "MONTHLY" as const : "SHIFT" as const,
          baseKop: BigInt(e?.payType === "HOURLY" ? rate * 12 : rate),
        };
      }),
      skipDuplicates: true,
    });
  }
  return db.earningProfile.findMany({ where: { userId: { in: userIds } } });
}
type ProfileRow = Awaited<ReturnType<typeof ensureProfiles>>[number];

async function teamUsers(legalEntityId: string, outletId?: string) {
  return db.user.findMany({
    where: { isActive: true, ...(outletId ? { employee: { outletId, legalEntityId, status: "ACTIVE" } } : {}), role: { notIn: NO_EARNINGS_ROLES as never[] }, OR: [{ memberships: { some: { legalEntityId } } }, { memberships: { none: {} } }] },
    select: { id: true, name: true, role: true, email: true }, orderBy: { name: "asc" },
  });
}

// ───────────── Статистика смен ─────────────

type StatRow = Awaited<ReturnType<typeof db.cashierShiftStat.findMany>>[number];
const toStat = (r: StatRow): ShiftStat => ({ userId: r.userId, outletId: r.outletId, date: toDateOnly(r.date)!, revenueKop: Number(r.revenueKop), receipts: r.receipts, data: (r.data as unknown as ShiftData) ?? emptyShiftData() });

async function productCategories() {
  const ps = await db.product.findMany({ select: { id: true, category: { select: { name: true } } } });
  return new Map(ps.map((p) => [p.id, p.category?.name ?? null]));
}

type ReceiptWithLines = Prisma.PosReceiptGetPayload<{ include: { lines: true } }>;
function forStat(rs: ReceiptWithLines[], cats: Map<string, string | null>) {
  return rs.map((r) => ({
    soldAt: r.soldAt, totalKop: Number(r.totalKop), refund: r.type === "REFUND", cancelled: r.status === "CANCELLED",
    lines: r.lines.map((l) => ({ name: l.name, qtyMilli: l.qtyMilli, amountKop: Number(l.amountKop), category: l.productId ? cats.get(l.productId) ?? null : null, weighted: l.isWeighted, discountKop: Number(l.discountKop) })),
  }));
}
const COUNTED: ("PENDING" | "FISCALIZED")[] = ["PENDING" , "FISCALIZED"];
/** Для качества чеков нужны и аннулированные (доля отмен), в выручку они не идут. */
const COUNTED_AND_CANCELLED: ("PENDING" | "FISCALIZED" | "CANCELLED")[] = [...COUNTED, "CANCELLED"];

/** Итоги закрытых смен кассы по каждому кассиру (только его чеки). Повторный вызов ничего не дублирует. */
export async function syncPosStats(legalEntityId: string) {
  const since = new Date(Date.now() - 62 * 86_400_000);
  const shifts = await db.posShift.findMany({ where: { legalEntityId, status: "CLOSED", closedAt: { gte: since } }, select: { id: true, outletId: true, openedAt: true } });
  if (!shifts.length) return 0;
  const existing = await db.cashierShiftStat.findMany({ where: { posShiftId: { in: shifts.map((s) => s.id) } }, select: { posShiftId: true, userId: true, date: true, key: true } });
  const done = new Set(existing.map((s) => `${s.posShiftId}:${s.userId}:${toDateOnly(s.date)}`));
  // Старые записи без даты в ключе — смена уже сведена целиком, не делим её задним числом.
  const legacy = new Set(existing.filter((s) => s.key === `pos:${s.posShiftId}:${s.userId}`).map((s) => `${s.posShiftId}:${s.userId}`));
  const cats = await productCategories();
  const receipts = await db.posReceipt.findMany({ where: { shiftId: { in: shifts.map((s) => s.id) }, status: { in: COUNTED_AND_CANCELLED }, payKind: { in: ["SALE", "SETTLEMENT"] } }, include: { lines: true } });
  const rows: Prisma.CashierShiftStatCreateManyInput[] = [];
  for (const s of shifts) {
    const groups = new Map<string, ReceiptWithLines[]>();
    for (const r of receipts) {
      if (r.shiftId !== s.id) continue;
      const date = todayMsk(r.soldAt);
      const k = `${r.cashierId}:${date}`;
      groups.set(k, [...(groups.get(k) ?? []), r]);
    }
    for (const [k, rs] of groups) {
      const userId = k.slice(0, k.lastIndexOf(":")), date = k.slice(k.lastIndexOf(":") + 1);
      if (legacy.has(`${s.id}:${userId}`) || done.has(`${s.id}:${userId}:${date}`)) continue;
      if (!rs.some((r) => r.status !== "CANCELLED")) continue;
      const a = aggregateReceipts(forStat(rs, cats));
      rows.push({ key: `pos:${s.id}:${userId}:${date}`, legalEntityId, outletId: s.outletId, userId, posShiftId: s.id, date: parseDateOnly(date), revenueKop: BigInt(a.revenueKop), receipts: a.receipts, data: a.data as never });
    }
  }
  if (rows.length) await db.cashierShiftStat.createMany({ data: rows, skipDuplicates: true });
  return rows.length;
}

/**
 * Качество чеков (позиции, допродажи, возвраты, скидки) у смен, посчитанных до появления слабых мест, досчитывается по чекам.
 * Демо-история приходит с готовыми данными. Смены без чеков помечаются пустым значением и больше не проверяются.
 */
async function backfillQuality(legalEntityId: string) {
  const ids = await db.$queryRaw<{ id: string }[]>`SELECT id FROM "CashierShiftStat" WHERE "legalEntityId" = ${legalEntityId} AND demo = false AND "posShiftId" IS NOT NULL AND NOT (data ? 'q') ORDER BY date DESC LIMIT 40`;
  if (!ids.length) return 0;
  const rows = await db.cashierShiftStat.findMany({ where: { id: { in: ids.map((r) => r.id) } } });
  const receipts = await db.posReceipt.findMany({ where: { shiftId: { in: [...new Set(rows.map((r) => r.posShiftId!))] }, status: { in: COUNTED_AND_CANCELLED }, payKind: { in: ["SALE", "SETTLEMENT"] } }, include: { lines: true } });
  const cats = await productCategories();
  const ops = rows.map((r) => {
    const legacy = r.key === `pos:${r.posShiftId}:${r.userId}`;
    const date = toDateOnly(r.date);
    const mine = receipts.filter((x) => x.shiftId === r.posShiftId && x.cashierId === r.userId && (legacy || todayMsk(x.soldAt) === date));
    const a = aggregateReceipts(forStat(mine, cats));
    const data = { ...(r.data as unknown as ShiftData), q: a.data.q ?? {} };
    return db.cashierShiftStat.update({ where: { id: r.id }, data: { data: data as never } });
  });
  for (let i = 0; i < ops.length; i += 50) await db.$transaction(ops.slice(i, i + 50));
  return ops.length;
}

/** Продажи кассира за день по чекам (для живого прогресса). */
async function liveDay(userIds: string[], date: string, outletId?: string) {
  const { from, to } = dayRange(date);
  const rs = await db.posReceipt.findMany({ where: { outletId, cashierId: { in: userIds }, soldAt: { gte: from, lt: to }, status: { in: COUNTED_AND_CANCELLED }, payKind: { in: ["SALE", "SETTLEMENT"] } }, include: { lines: true } });
  if (!rs.length) return new Map<string, ReturnType<typeof aggregateReceipts>>();
  const cats = await productCategories();
  const out = new Map<string, ReturnType<typeof aggregateReceipts>>();
  for (const id of userIds) {
    const mine = rs.filter((r) => r.cashierId === id);
    if (mine.length) out.set(id, aggregateReceipts(forStat(mine, cats)));
  }
  return out;
}

function mergeData(stats: { revenueKop: number; receipts: number; data: ShiftData }[]) {
  const out = { revenueKop: 0, receipts: 0, data: emptyShiftData() };
  for (const s of stats) {
    out.revenueKop += s.revenueKop; out.receipts += s.receipts;
    for (const [h, v] of Object.entries(s.data.hours)) { const x = (out.data.hours[h] ??= { r: 0, n: 0 }); x.r += v.r; x.n += v.n; }
    for (const [c, v] of Object.entries(s.data.categories)) out.data.categories[c] = (out.data.categories[c] ?? 0) + v;
    for (const [n, p] of Object.entries(s.data.products)) {
      const x = (out.data.products[n] ??= { q: 0, r: 0, w: {}, c: p.c });
      x.q += p.q; x.r += p.r;
      for (const [w, q] of Object.entries(p.w)) x.w[w as keyof typeof x.w] = (x.w[w as keyof typeof x.w] ?? 0) + (q ?? 0);
    }
  }
  return out;
}

// ───────────── Бюджет бонусов ─────────────

export class Budget {
  private used = new Map<string, number>();
  constructor(private s: SettingsRow) {}
  static async load(s: SettingsRow, months: string[], tx: Pick<typeof db, "earningEntry"> = db) {
    const b = new Budget(s);
    const rows = await tx.earningEntry.groupBy({ by: ["month", "outletId"], where: { legalEntityId: s.legalEntityId, month: { in: months }, kind: { in: [...BONUS_KINDS] }, status: { not: "REJECTED" } }, _sum: { amountKop: true } });
    for (const r of rows) {
      const v = num(r._sum.amountKop);
      b.add(r.month, null, v);
      if (r.outletId) b.add(r.month, r.outletId, v);
    }
    return b;
  }
  private add(month: string, outletId: string | null, v: number) { const k = `${month}|${outletId ?? ""}`; this.used.set(k, (this.used.get(k) ?? 0) + v); }
  usedKop(month: string, outletId?: string | null) { return this.used.get(`${month}|${outletId ?? ""}`) ?? 0; }
  outletLimit(outletId: string | null | undefined) { const m = (this.s.outletBudgets as Record<string, number> | null) ?? {}; return outletId && m[outletId] != null ? m[outletId] : null; }
  left(month: string, outletId?: string | null) {
    const company = Number(this.s.monthlyBudgetKop) - this.usedKop(month);
    const ol = this.outletLimit(outletId);
    return Math.max(0, ol == null ? company : Math.min(company, ol - this.usedKop(month, outletId)));
  }
  /** Списать сумму из бюджета (с обрезкой по остатку). */
  take(month: string, outletId: string | null | undefined, amount: number) {
    const ol = this.outletLimit(outletId);
    const c = capToBudget(amount, Number(this.s.monthlyBudgetKop), this.usedKop(month));
    let res = c;
    if (ol != null) {
      const o = capToBudget(c.amount, ol, this.usedKop(month, outletId));
      res = { amount: o.amount, capped: c.capped || o.capped };
    }
    this.add(month, null, res.amount);
    if (outletId) this.add(month, outletId, res.amount);
    return res;
  }
}

// ───────────── Обработка смен: норма, цели, разбор ─────────────

interface GoalRow { id: string; kind: string; title: string; params: unknown; rewardKop: bigint; status: string; date: Date; userId: string }

/** На демо модель можно использовать только для текстов коуча; лимит — 200 вызовов в календарный день. */
const COACH_AI_DAY_CAP = 200;
const coachQuotaBlocked = { day: "", until: 0 };

async function coachAiBudget(today: string): Promise<boolean> {
  if (coachQuotaBlocked.day === today && Date.now() < coachQuotaBlocked.until) return false;
  const from = new Date(`${today}T00:00:00+03:00`);
  const n = await db.integrationLog.count({ where: { integration: "coach-ai", action: "wording", createdAt: { gte: from } } });
  return n < COACH_AI_DAY_CAP;
}

/**
 * Текст коуча: модель только переформулирует уже посчитанные факты (разбор смены и профиль).
 * Запрос пользователя не ждёт модель: сразу отдаём шаблон, формулировку считаем в фоне
 * (after() на Vercel, иначе fire-and-forget) и сохраняем в кэш дня. Квота/429 — шаблон, без повторов.
 * На демо путь разрешён при наличии ключа (лимит 200/день); в рабочей установке нужна настройка «разрешить внешнюю модель».
 */
const COACH_BG_TIMEOUT_MS = 15_000;
const COACH_MIN_GAP_MS = 5_000;
const coachJobs = new Map<string, Promise<void>>();
let coachChain: Promise<void> = Promise.resolve();
let lastCoachCallAt = 0;

function deferCoachJob(job: () => Promise<void>) {
  const run = () => { void job().catch((e) => { console.error("[earnings.coach] фоновая формулировка не удалась", e instanceof Error ? e.message : e); }); };
  try { after(run); } catch { run(); }
}

/** В тестах фоновую работу ждём, чтобы результат был предсказуем; на сервере — после ответа. */
async function background(job: () => Promise<void>) {
  if (process.env.VITEST) { await job().catch(() => undefined); return; }
  deferCoachJob(job);
}

function scheduleCoachJob(cacheKey: string, job: () => Promise<void>) {
  if (coachJobs.has(cacheKey)) return;
  const work = new Promise<void>((resolve) => {
    deferCoachJob(async () => {
      const run = async () => {
        try {
          const wait = COACH_MIN_GAP_MS - (Date.now() - lastCoachCallAt);
          if (wait > 0) await new Promise((r) => setTimeout(r, wait));
          lastCoachCallAt = Date.now();
          await job();
        } finally {
          coachJobs.delete(cacheKey);
          resolve();
        }
      };
      coachChain = coachChain.then(run, run);
      await coachChain;
    });
  });
  coachJobs.set(cacheKey, work);
}

type CoachSink = (text: string) => Promise<void>;

async function coachWording(template: string, facts: string, sink?: CoachSink): Promise<{ text: string; usedModel: boolean }> {
  if (!aiConfigured()) return { text: template, usedModel: false };
  if (!isDemo() && !((await getSetting<boolean>("ai.allowExternal")) ?? false)) return { text: template, usedModel: false };
  const today = todayMsk();
  const factLine = readableCoachFacts(facts);
  const hash = createHash("sha256").update(`${template}\n${factLine}`).digest("hex").slice(0, 24);
  const cacheKey = `coach-ai:${today}:${hash}`;
  const cached = await db.integrationLog.findUnique({ where: { dedupeKey: cacheKey } });
  if (cached?.status === "OK" && cached.message) {
    if (sink) await sink(cached.message).catch(() => undefined);
    return { text: cached.message, usedModel: true };
  }
  if (cached?.status === "SKIPPED") return { text: template, usedModel: false };
  if (!(await coachAiBudget(today))) return { text: template, usedModel: false };
  scheduleCoachJob(cacheKey, async () => {
    if (!(await coachAiBudget(today))) return;
    const again = await db.integrationLog.findUnique({ where: { dedupeKey: cacheKey } });
    if (again?.status === "OK" && again.message) {
      if (sink) await sink(again.message).catch(() => undefined);
      return;
    }
    try {
      const chat = await aiChat([
        { role: "system", content: "Ты дружелюбный коуч продавца пекарни ХЛЕБНО. Перефразируй текст по-русски, 2–3 коротких предложения, на «вы». Используй ТОЛЬКО числа из фактов, ничего не придумывай, не обещай денег сверх указанного." },
        { role: "user", content: `Факты:\n${factLine}\n\nЧерновик:\n${template}` },
      ], { timeoutMs: COACH_BG_TIMEOUT_MS, attempts: 1, maxTokens: 1500 });
      const out = chat.text.trim().slice(0, 1200);
      if (!out) return;
      await recordAiUsage("coach", chat.usage);
      await db.integrationLog.create({ data: { integration: "coach-ai", action: "wording", status: "OK", message: out, dedupeKey: cacheKey } }).catch(() => undefined);
      if (sink) await sink(out).catch(() => undefined);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      if (isAiQuotaError(msg)) {
        // Не кэшируем отказ: после пополнения квоты в тот же день формулировки снова можно запросить.
        coachQuotaBlocked.day = today;
        coachQuotaBlocked.until = Date.now() + 6 * 3600_000;
      }
    }
  });
  return { text: template, usedModel: false };
}

function recapFactsFromStored(recap: unknown): RecapFacts | null {
  if (!recap || typeof recap !== "object") return null;
  const o = recap as Record<string, unknown>;
  if (typeof o.revenueKop !== "number" || typeof o.receipts !== "number") return null;
  return {
    revenueKop: o.revenueKop,
    normKop: typeof o.normKop === "number" ? o.normKop : null,
    receipts: o.receipts,
    avgCheckKop: typeof o.avgCheckKop === "number" ? o.avgCheckKop : 0,
    earnedKop: typeof o.earnedKop === "number" ? o.earnedKop : 0,
    goals: Array.isArray(o.goals) ? o.goals as RecapFacts["goals"] : [],
    bestHour: typeof o.bestHour === "number" ? o.bestHour : null,
    tip: typeof o.tip === "string" ? o.tip : "",
  };
}

/** Если разбор ещё шаблонный — поставить фоновую формулировку; первый ответ не ждёт модель. */
async function enrichStoredRecap(row: { id: string; demo: boolean; date: Date; recap: unknown }) {
  if (row.demo) return;
  const date = toDateOnly(row.date);
  if (!date || date < addDays(todayMsk(), -1)) return;
  const recap = row.recap as { text?: string; usedModel?: boolean } | null;
  if (!recap || recap.usedModel) return;
  const facts = recapFactsFromStored(recap);
  if (!facts) return;
  const template = typeof recap.text === "string" && recap.text ? recap.text : recapText(facts);
  const w = await coachWording(template, readableCoachFacts(facts), async (text) => {
    const next = { ...recap, text, usedModel: true };
    await db.cashierShiftStat.update({ where: { id: row.id }, data: { recap: next as never } });
    row.recap = next;
  });
  if (w.usedModel) row.recap = { ...recap, text: w.text, usedModel: true };
}

function goalRules(s: SettingsRow, shiftBudgetKop: number | null) {
  return { goalRewardKop: Number(s.goalRewardKop), minBonusKop: Number(s.minBonusKop), maxBonusKop: Number(s.maxBonusKop), goalsPerShift: s.goalsPerShift, shiftBudgetKop };
}

/** Бюджет на цели одной смены: остаток месяца, поделённый на оставшиеся смены всех кассиров (≈5 смен в неделю). */
function shiftGoalBudget(s: SettingsRow, budget: Budget, date: string, outletId: string, cashiers: number) {
  const month = monthOf(date);
  const left = budget.left(month, outletId);
  const daysLeft = daysIn(month) - Number(date.slice(8, 10)) + 1;
  const shiftsLeft = Math.max(1, Math.round(Math.max(1, cashiers) * daysLeft * (5 / 7)));
  const share = Math.floor(left / shiftsLeft) * 3; // цели берут примерно треть потенциала — даём запас
  if (left < Number(s.minBonusKop)) return 0;
  return Math.min(left, Math.max(Number(s.minBonusKop), share));
}

/**
 * Обрабатывает новые итоги смен: норма на дату смены, бонусы за норму (фиксированные суммы, с лимитом бюджета),
 * проверка целей смены, разбор смены. Начисления — только за текущий и прошлый месяц.
 */
export async function processPendingStats(legalEntityId: string) {
  const pending = await db.cashierShiftStat.findMany({ where: { legalEntityId, normKop: null }, orderBy: [{ date: "asc" }, { createdAt: "asc" }], take: 400 });
  if (!pending.length) return 0;
  const s = await earningSettings(legalEntityId);
  const today = todayMsk();
  const minDate = startOfMonth(addDays(startOfMonth(today), -1));
  const months = [...new Set(pending.map((p) => monthOf(toDateOnly(p.date)!)).filter((m) => m >= monthOf(minDate)))];
  const budget = await Budget.load(s, months);
  const all = await db.cashierShiftStat.findMany({ where: { legalEntityId, date: { gte: parseDateOnly(addDays(today, -400)) } }, orderBy: { date: "asc" } });
  const stats = all.map((r) => ({ row: r, stat: toStat(r) }));
  const users = [...new Set(pending.map((p) => p.userId))];
  const profiles = new Map((await ensureProfiles(legalEntityId, users)).map((p) => [p.userId, p]));
  const minGoalDate = parseDateOnly(toDateOnly(pending[0].date)!);
  const goals: GoalRow[] = await db.coachGoal.findMany({ where: { userId: { in: users }, date: { gte: minGoalDate } } });
  const cashiers = new Set(all.filter((r) => toDateOnly(r.date)! >= addDays(today, -30)).map((r) => r.userId)).size;

  const entries: Prisma.EarningEntryCreateManyInput[] = [];
  const newGoals: (Prisma.CoachGoalCreateManyInput & { id: string })[] = [];
  const goalUpdates: { id: string; status: "ACHIEVED" | "MISSED"; progress: unknown }[] = [];
  const statUpdates: { id: string; normKop: number; recap: unknown }[] = [];

  for (const p of pending) {
    const date = toDateOnly(p.date)!;
    const month = monthOf(date);
    const prof = profiles.get(p.userId)!;
    const own = stats.filter((x) => x.row.userId === p.userId && x.stat.date < date).map((x) => x.stat);
    const peers = stats.filter((x) => x.row.userId !== p.userId && x.row.outletId === p.outletId && x.stat.date < date && x.stat.date >= addDays(date, -180)).map((x) => x.stat);
    const norm = computeNorm({ own, peers, date, outletId: p.outletId, upliftBp: s.normUpliftBp, defaultNormKop: Number(s.defaultNormKop), overrideKop: prof.normOverrideKop == null ? null : Number(prof.normOverrideKop) });
    const pay = prof.active && date >= minDate;
    const cur = toStat(p);
    let earned = 0;
    const capNote = (c: { capped: boolean }) => (c.capped ? "Урезано: исчерпан месячный бюджет бонусов" : null);
    if (pay && prof.normEnabled) {
      const nb = normBonus(cur.revenueKop, norm.normKop, { normBonusKop: Number(prof.normBonusKop), tierPctBp: prof.tierPctBp, tierBonusKop: Number(prof.tierBonusKop) });
      if (nb.base > 0) {
        const c = budget.take(month, p.outletId, nb.base);
        if (c.amount > 0) entries.push({ key: `norm:${p.key}`, legalEntityId, outletId: p.outletId, userId: p.userId, month, date: p.date, kind: "NORM", amountKop: BigInt(c.amount), title: `Норма смены выполнена: ${formatRub(cur.revenueKop)} из ${formatRub(norm.normKop)}`, sourceType: "shift-stat", sourceId: p.id, note: capNote(c), demo: p.demo });
        earned += c.amount;
      }
      if (nb.tier > 0) {
        const c = budget.take(month, p.outletId, nb.tier);
        if (c.amount > 0) entries.push({ key: `tier:${p.key}`, legalEntityId, outletId: p.outletId, userId: p.userId, month, date: p.date, kind: "NORM_TIER", amountKop: BigInt(c.amount), title: `Перевыполнение нормы на ${(prof.tierPctBp / 100).toFixed(0)}%+`, sourceType: "shift-stat", sourceId: p.id, note: capNote(c), demo: p.demo });
        earned += c.amount;
      }
    }

    // Цели смены. Для демо-истории цели «задним числом» строятся тем же движком по данным до этой смены.
    let dayGoals = goals.filter((g) => g.userId === p.userId && toDateOnly(g.date) === date);
    const ownProfile = buildProfile(own, peers);
    if (p.demo && !dayGoals.length && s.coachEnabled && prof.coachEnabled) {
      const drafts = generateGoals(ownProfile, own, peers, goalRules(s, pay ? shiftGoalBudget(s, budget, date, p.outletId, cashiers) : null));
      for (const d of drafts) {
        const g: Prisma.CoachGoalCreateManyInput & { id: string } = { id: randomUUID(), legalEntityId, outletId: p.outletId, userId: p.userId, date: p.date, kind: d.kind, title: d.title, params: d.params as never, rewardKop: BigInt(d.rewardKop), status: "ACTIVE", reason: d.reason, demo: true };
        newGoals.push(g);
        dayGoals.push({ id: g.id, kind: d.kind, title: d.title, params: d.params, rewardKop: BigInt(d.rewardKop), status: "ACTIVE", date: p.date, userId: p.userId });
      }
    }
    const dayData = mergeData(stats.filter((x) => x.row.userId === p.userId && x.stat.date === date).map((x) => x.stat));
    const evaluated: { kind: GoalKind; params: GoalParams; progress: ReturnType<typeof goalProgress>; title: string; rewardKop: number; done: boolean }[] = [];
    dayGoals = dayGoals.filter((g) => g.status === "ACTIVE" || g.status === "ACHIEVED" || g.status === "MISSED");
    // Цели — на кассира и рабочий день: считаются по всем его сменам за день. Пока день идёт, невыполненная цель
    // остаётся активной (следующая смена того же дня продолжает счёт); «не выполнена» — только когда день закончился.
    const dayOpen = !p.demo && date >= today;
    for (const g of dayGoals) {
      const prog = goalProgress(g.kind as GoalKind, g.params as GoalParams, dayData);
      evaluated.push({ kind: g.kind as GoalKind, params: g.params as GoalParams, progress: prog, title: g.title, rewardKop: Number(g.rewardKop), done: prog.done });
      // Закрытая «невыполненной» цель повышается, если поздняя смена того же дня её всё-таки выполнила.
      if (g.status === "ACHIEVED" || (g.status === "MISSED" && (p.demo || !prog.done))) continue;
      if (!prog.done && dayOpen) continue;
      const fresh = newGoals.find((x) => x.id === g.id);
      if (fresh) { fresh.status = prog.done ? "ACHIEVED" : "MISSED"; fresh.progress = prog as never; }
      else goalUpdates.push({ id: g.id, status: prog.done ? "ACHIEVED" : "MISSED", progress: prog });
      g.status = prog.done ? "ACHIEVED" : "MISSED";
      // Цель по сроку годности оплачивается за каждую проданную штуку, даже если цель выполнена не полностью.
      const payout = goalPayout(g.kind as GoalKind, g.params as GoalParams, Number(g.rewardKop), prog);
      if (payout > 0 && pay) {
        const c = budget.take(month, p.outletId, payout);
        const partial = !prog.done ? `Продано ${prog.current} из ${prog.target} шт` : null;
        if (c.amount > 0) entries.push({ key: `goal:${g.id}`, legalEntityId, outletId: p.outletId, userId: p.userId, month, date: p.date, kind: "GOAL", amountKop: BigInt(c.amount), title: `Цель смены: ${g.title}`, sourceType: "coach-goal", sourceId: g.id, note: capNote(c) ?? partial, demo: p.demo });
        earned += c.amount;
      }
    }

    const tip = recapTip(evaluated, ownProfile.shifts ? ownProfile : null, { revenueKop: cur.revenueKop, normKop: norm.normKop, receipts: cur.receipts });
    const facts = { revenueKop: cur.revenueKop, normKop: norm.normKop, receipts: cur.receipts, avgCheckKop: cur.receipts ? Math.round(cur.revenueKop / cur.receipts) : 0, earnedKop: earned, goals: evaluated.map((e) => ({ title: e.title, done: e.done, rewardKop: e.rewardKop, label: e.progress.label })), bestHour: bestHourOf(cur.data), tip };
    const template = recapText(facts);
    const recap = { ...facts, text: template, usedModel: false, coldStart: norm.coldStart };
    // Модель — только для свежих настоящих смен (не для массовой демо-истории); запрос не ждёт ответ модели.
    if (!p.demo && date >= addDays(today, -1)) {
      const wording = await coachWording(template, readableCoachFacts(facts), async (text) => {
        await db.cashierShiftStat.update({ where: { id: p.id }, data: { recap: { ...facts, text, usedModel: true, coldStart: norm.coldStart } as never } });
      });
      recap.text = wording.text;
      recap.usedModel = wording.usedModel;
    }
    statUpdates.push({ id: p.id, normKop: norm.normKop, recap });
  }

  if (newGoals.length) await db.coachGoal.createMany({ data: newGoals, skipDuplicates: true });
  if (entries.length) await db.earningEntry.createMany({ data: entries, skipDuplicates: true });
  const ops: Prisma.PrismaPromise<unknown>[] = [
    ...goalUpdates.map((g) => db.coachGoal.update({ where: { id: g.id }, data: { status: g.status, progress: g.progress as never } })),
    ...statUpdates.map((u) => db.cashierShiftStat.update({ where: { id: u.id }, data: { normKop: BigInt(u.normKop), recap: u.recap as never } })),
  ];
  for (let i = 0; i < ops.length; i += 50) await db.$transaction(ops.slice(i, i + 50));
  return pending.length;
}

function bestHourOf(d: ShiftData): number | null {
  const e = Object.entries(d.hours).sort((a, b) => b[1].r - a[1].r)[0];
  return e ? Number(e[0]) : null;
}

/**
 * Цели прошедших рабочих дней подводятся по чекам того дня (soldAt), даже если смена ещё открыта и перешла за полночь.
 * Чеки после полуночи относятся уже к новому дню и вчерашнюю цель не двигают.
 */
async function settlePastGoals(legalEntityId: string) {
  const today = todayMsk();
  const stale = uniqueLiveGoals(await db.coachGoal.findMany({ where: { legalEntityId, status: { in: ["ACTIVE", "PROPOSED"] }, date: { lt: parseDateOnly(today) } }, orderBy: { createdAt: "asc" } }));
  if (!stale.length) return;
  const extras = await db.coachGoal.findMany({ where: { legalEntityId, status: { in: ["ACTIVE", "PROPOSED"] }, date: { lt: parseDateOnly(today) }, id: { notIn: stale.map((g) => g.id) } }, select: { id: true } });
  if (extras.length) await db.coachGoal.updateMany({ where: { id: { in: extras.map((g) => g.id) } }, data: { status: "DISABLED" } });
  const users = [...new Set(stale.map((g) => g.userId))];
  const dates = [...new Set(stale.map((g) => toDateOnly(g.date)!))].sort();
  const s = await earningSettings(legalEntityId);
  const minDate = startOfMonth(addDays(startOfMonth(today), -1));
  const budget = await Budget.load(s, [...new Set(dates.map(monthOf).filter((m) => m >= monthOf(minDate)))]);
  const profiles = new Map((await ensureProfiles(legalEntityId, users)).map((p) => [p.userId, p]));
  const entries: Prisma.EarningEntryCreateManyInput[] = [];
  const updates: { id: string; status: "ACHIEVED" | "MISSED"; progress: unknown }[] = [];
  for (const date of dates) {
    const live = await liveDay(users, date);
    for (const g of stale.filter((x) => toDateOnly(x.date) === date)) {
      const cur = live.get(g.userId) ?? { revenueKop: 0, receipts: 0, data: emptyShiftData() };
      const prog = goalProgress(g.kind as GoalKind, g.params as unknown as GoalParams, cur);
      const done = prog.done && g.status === "ACTIVE";
      const payout = g.status === "ACTIVE" ? goalPayout(g.kind as GoalKind, g.params as unknown as GoalParams, Number(g.rewardKop), prog) : 0;
      if (payout > 0 && date >= minDate) {
        const prof = profiles.get(g.userId);
        const c = budget.take(monthOf(date), prof?.outletId ?? g.outletId, payout);
        if (c.amount > 0) entries.push({ key: `goal:${g.id}`, legalEntityId, outletId: g.outletId, userId: g.userId, month: monthOf(date), date: g.date, kind: "GOAL", amountKop: BigInt(c.amount), title: `Цель смены: ${g.title}`, sourceType: "coach-goal", sourceId: g.id, note: c.capped ? "Урезано: исчерпан месячный бюджет бонусов" : !prog.done ? `Продано ${prog.current} из ${prog.target} шт` : null, decidedAt: new Date() });
      }
      updates.push({ id: g.id, status: done ? "ACHIEVED" : "MISSED", progress: prog });
    }
  }
  if (entries.length) await db.earningEntry.createMany({ data: entries, skipDuplicates: true });
  const ops = updates.map((u) => db.coachGoal.update({ where: { id: u.id }, data: { status: u.status, progress: u.progress as never } }));
  for (let i = 0; i < ops.length; i += 50) await db.$transaction(ops.slice(i, i + 50));
}

/** Показатели ролей с автоматическим источником данных (пекарь, кладовщик, курьер). */
export async function syncRoleMetrics(legalEntityId: string, month: string) {
  const s = await earningSettings(legalEntityId);
  const users = await db.user.findMany({ where: { isActive: true, role: { in: ["BAKER", "STOREKEEPER", "COURIER"] } }, select: { id: true, role: true } });
  if (!users.length) return 0;
  const profiles = new Map((await ensureProfiles(legalEntityId, users.map((u) => u.id))).map((p) => [p.userId, p]));
  const from = new Date(`${month}-01T00:00:00+03:00`), to = new Date(new Date(`${endOfMonth(`${month}-01`)}T00:00:00+03:00`).getTime() + 86_400_000);
  const found: { userId: string; key: string; sourceId: string; date: Date; title: string }[] = [];
  const ids = (role: string) => users.filter((u) => u.role === role && profiles.get(u.id)?.active).map((u) => u.id);
  const bakers = ids("BAKER"), keepers = ids("STOREKEEPER"), couriers = ids("COURIER");
  if (bakers.length && metricReward(s, "baker.batch_clean").enabled) {
    const ts = await db.productionTask.findMany({ where: { legalEntityId, assigneeId: { in: bakers }, status: "DONE", date: { gte: parseDateOnly(`${month}-01`), lte: parseDateOnly(endOfMonth(`${month}-01`)) } }, include: { recipe: { select: { name: true } } } });
    for (const t of ts) if (batchClean(t)) found.push({ userId: t.assigneeId!, key: "baker.batch_clean", sourceId: t.id, date: t.date, title: `Партия без брака: ${t.recipe.name}, ${t.actualQty} шт` });
  }
  if (keepers.length && metricReward(s, "storekeeper.stocktake_clean").enabled) {
    const st = await db.stocktake.findMany({ where: { legalEntityId, createdById: { in: keepers }, status: "POSTED", postedAt: { gte: from, lt: to } }, include: { lines: true } });
    for (const t of st) if (stocktakeClean(t.lines)) found.push({ userId: t.createdById!, key: "storekeeper.stocktake_clean", sourceId: t.id, date: t.date, title: "Инвентаризация без расхождений" });
  }
  if (couriers.length && metricReward(s, "courier.on_time").enabled) {
    const ds = await db.delivery.findMany({ where: { courierId: { in: couriers }, status: "DELIVERED", deliveredAt: { gte: from, lt: to }, order: { legalEntityId } }, include: { order: { select: { number: true } } } });
    for (const d of ds) if (deliveryOnTime(d)) found.push({ userId: d.courierId!, key: "courier.on_time", sourceId: d.id, date: parseDateOnly(todayMsk(d.deliveredAt!)), title: `Доставка вовремя: заказ ${d.order.number}` });
  }
  if (!found.length) return 0;
  const existing = new Set((await db.earningEntry.findMany({ where: { key: { in: found.map((f) => `metric:${f.key}:${f.sourceId}`) } }, select: { key: true } })).map((e) => e.key));
  const fresh = found.filter((f) => !existing.has(`metric:${f.key}:${f.sourceId}`));
  if (!fresh.length) return 0;
  const budget = await Budget.load(s, [month]);
  const rows: Prisma.EarningEntryCreateManyInput[] = [];
  for (const f of fresh) {
    const prof = profiles.get(f.userId);
    const r = metricReward(s, f.key);
    const c = budget.take(month, prof?.outletId ?? null, boundReward(r.rewardKop, Number(s.minBonusKop), Number(s.maxBonusKop)));
    if (c.amount <= 0) continue;
    rows.push({ key: `metric:${f.key}:${f.sourceId}`, legalEntityId, outletId: prof?.outletId ?? null, userId: f.userId, month, date: f.date, kind: "METRIC", amountKop: BigInt(c.amount), title: f.title, sourceType: f.key, sourceId: f.sourceId, note: c.capped ? "Урезано: исчерпан месячный бюджет бонусов" : null });
  }
  if (rows.length) await db.earningEntry.createMany({ data: rows, skipDuplicates: true });
  return rows.length;
}

export async function syncEarnings(legalEntityId: string) {
  await syncPosStats(legalEntityId);
  await backfillQuality(legalEntityId);
  await processPendingStats(legalEntityId);
  await settlePastGoals(legalEntityId);
  await syncRoleMetrics(legalEntityId, monthOf(todayMsk()));
}

// ───────────── Цели на сегодня ─────────────


export type ShiftRecap = {
  revenueKop: number; normKop: number | null; receipts: number; avgCheckKop: number; earnedKop: number;
  goals: { title: string; done: boolean; rewardKop: number; label: string }[];
  tip: string; text: string; usedModel: boolean; coldStart: boolean;
};

/** Итоги только что закрытой смены кассира: норма, цели и совет. Ошибка сведения не должна ронять Z-отчёт. */
export async function recapAfterClose(legalEntityId: string, userId: string, shiftId: string): Promise<ShiftRecap | null> {
  try {
    await syncPosStats(legalEntityId);
    await processPendingStats(legalEntityId);
    const rows = await db.cashierShiftStat.findMany({ where: { posShiftId: shiftId, userId }, orderBy: { date: "desc" } });
    const today = todayMsk();
    const row = rows.find((r) => toDateOnly(r.date) === today) ?? rows[0];
    if (row) await enrichStoredRecap(row);
    const recap = row?.recap as ShiftRecap | null;
    return recap && typeof recap.text === "string" ? recap : null;
  } catch {
    console.error("[earnings.recap] не удалось подвести итоги смены", shiftId);
    return null;
  }
}

async function cashierOutlet(userId: string, legalEntityId: string, prof: ProfileRow | undefined, own: ShiftStat[], hint?: string | null) {
  if (hint) return hint;
  if (prof?.outletId) return prof.outletId;
  const emp = await db.employee.findUnique({ where: { userId }, select: { outletId: true } });
  if (emp?.outletId) return emp.outletId;
  if (own.length) {
    const c = new Map<string, number>();
    for (const s of own) c.set(s.outletId, (c.get(s.outletId) ?? 0) + 1);
    return [...c.entries()].sort((a, b) => b[1] - a[1])[0][0];
  }
  return (await db.outlet.findFirst({ where: { legalEntityId }, orderBy: { createdAt: "asc" } }))?.id ?? null;
}

/** Блокировка на время создания целей кассира на дату (гонка параллельных запросов). */
async function lockCashierDay(tx: Prisma.TransactionClient, userId: string, date: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"earnings.goals"}), hashtext(${`${userId}:${date}`}))`;
}

const SPOT_GOALS_ALLOWED = (s: SettingsRow) => ({ expiry: s.goalsExpiry, weak: s.goalsWeakSpot, generic: s.goalsGeneric });

/** Кто сейчас на смене точки: открывший смену, кассиры с чеками в открытой смене и тот, кто запросил (если он кассир). Порядок устойчивый. */
async function onShiftCashiers(legalEntityId: string, outletId: string, requesterId?: string | null): Promise<string[]> {
  const shift = await db.posShift.findFirst({ where: { outletId, status: "OPEN" }, select: { id: true, openedById: true } });
  const ids: string[] = [];
  const add = (id: string | null | undefined) => { if (id && !ids.includes(id)) ids.push(id); };
  if (shift) {
    add(shift.openedById);
    const rs = await db.posReceipt.findMany({ where: { shiftId: shift.id }, select: { cashierId: true }, orderBy: { soldAt: "asc" }, take: 500 });
    for (const r of rs) add(r.cashierId);
  }
  add(requesterId);
  if (!ids.length) return [];
  const users = await db.user.findMany({ where: { id: { in: ids }, isActive: true }, select: { id: true, role: true, permissions: true } });
  const profs = new Map((await ensureProfiles(legalEntityId, users.map((u) => u.id))).map((p) => [p.userId, p]));
  const ok = new Set(users.filter((u) => !NO_EARNINGS_ROLES.includes(u.role) && resolvePermissions(u.role as RoleCode, u.permissions).has("pos.use") && resolvePermissions(u.role as RoleCode, u.permissions).has("earnings.own") && profs.get(u.id)?.active && profs.get(u.id)?.coachEnabled).map((u) => u.id));
  return ids.filter((id) => ok.has(id));
}

/** Сколько бюджета бонусов ещё не занято: остаток месяца минус цели, которые сегодня выданы и ещё не оплачены. */
async function uncommittedBudget(s: SettingsRow, outletId: string, date: string, budget: Budget): Promise<number> {
  const live = await db.coachGoal.aggregate({ where: { outletId, date: parseDateOnly(date), status: { in: ["ACTIVE", "PROPOSED"] } }, _sum: { rewardKop: true } });
  return Math.max(0, budget.left(monthOf(date), outletId) - num(live._sum.rewardKop));
}

/** Слабое место сегодня: кандидаты по чекам, ведение по сменам и готовая цель. */
async function weakSpotToday(a: { legalEntityId: string; outletId: string; userId: string; today: string; own: ShiftStat[]; peers: ShiftStat[]; s: SettingsRow; write: boolean }) {
  const before = a.own.filter((x) => x.date < a.today);
  const candidates = a.s.goalsWeakSpot && before.filter((x) => x.data.q).length >= 5
    ? weakSpotCandidates({ own: before, peers: a.peers, date: a.today, minBonusKop: Number(a.s.minBonusKop), maxBonusKop: Number(a.s.maxBonusKop) })
    : [];
  if (!a.write) return { candidates, focus: null as SpotRow | null, candidate: null as SpotCandidate | null, past: [] as SpotRow[] };
  const f = await resolveFocus(db, { legalEntityId: a.legalEntityId, outletId: a.outletId, userId: a.userId, today: a.today, own: a.own, candidates, streakNeeded: a.s.weakSpotStreak, enabled: a.s.goalsWeakSpot });
  return { candidates, focus: f.active, candidate: f.candidate, past: f.past };
}

/** Сегодняшние цели по срокам годности других кассиров и всех кассиров смены, в виде для расчёта деления. */
async function liveGoalRows(userIds: string[], outletId: string, date: string, soldBy: (u: string, product: string) => number, client: Pick<typeof db, "coachGoal"> = db): Promise<LiveGoalRow[]> {
  const rows = await client.coachGoal.findMany({
    where: { date: parseDateOnly(date), status: { not: "DISABLED" }, OR: [{ userId: { in: userIds } }, { outletId, kind: "EXPIRY_SELL" }] },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((g) => {
    const p = g.params as unknown as GoalParams;
    return { id: g.id, userId: g.userId, kind: g.kind, status: g.status, dedupeKey: g.dedupeKey, target: g.kind === "EXPIRY_SELL" ? p.target : 0, unitBonusKop: p.unitBonusKop ?? 0, rewardKop: Number(g.rewardKop), sold: g.kind === "EXPIRY_SELL" ? soldBy(g.userId, p.product ?? "") : 0 };
  });
}

/** Цели на сегодняшний рабочий день: один набор на кассира, идемпотентно (блокировка + уникальный индекс). */
async function ensureTodayGoals(legalEntityId: string, userId: string, outletId: string, own: ShiftStat[], peers: ShiftStat[], s: SettingsRow, prof: ProfileRow, force = false, skipSync = false) {
  const today = todayMsk();
  const date = parseDateOnly(today);
  if (!force) {
    const rows = await db.coachGoal.findMany({ where: { userId, date }, orderBy: { createdAt: "asc" } });
    const existing = uniqueLiveGoals(rows);
    if (existing.length) {
      const extra = rows.filter((g) => (g.status === "ACTIVE" || g.status === "PROPOSED") && !existing.some((e) => e.id === g.id));
      if (extra.length) await db.coachGoal.updateMany({ where: { id: { in: extra.map((g) => g.id) } }, data: { status: "DISABLED" } });
      const added = await addWeakGoalIfMissing(legalEntityId, userId, outletId, today, rows, own, peers, s, prof);
      if (!skipSync) await background(async () => { await syncOutletCoach(legalEntityId, outletId, userId); });
      return added ? uniqueLiveGoals(await db.coachGoal.findMany({ where: { userId, date }, orderBy: { createdAt: "asc" } })) : existing;
    }
  }
  if (!s.coachEnabled || !prof.coachEnabled || !prof.active) return uniqueLiveGoals(await db.coachGoal.findMany({ where: { userId, date } }));
  const before = own.filter((x) => x.date < today);
  const budget = await Budget.load(s, [monthOf(today)]);
  const cashiers = new Set(peers.filter((p) => p.date >= addDays(today, -30)).map((p) => p.userId)).size + 1;
  const shiftBudget = shiftGoalBudget(s, budget, today, outletId, cashiers);
  const generic = generateGoals(buildProfile(before, peers), before, peers, { ...goalRules(s, null), goalsPerShift: 3 });
  const spot = await weakSpotToday({ legalEntityId, outletId, userId, today, own, peers, s, write: true });
  const weak = spot.candidate ? spotGoalDraft(spot.candidate, weekday(today)) : null;
  // Сроки годности: план точки, поделённый между кассирами смены с учётом уже выданных целей других.
  let expiry: GoalDraft[] = [];
  if (s.goalsExpiry) {
    const ex = await outletExpiry(s, outletId, today);
    if (ex.plan.length) {
      const team = [...new Set([...(await onShiftCashiers(legalEntityId, outletId, userId)), userId])];
      const live = await liveDay(team, today);
      const soldBy = (u: string, product: string) => Math.floor(live.get(u)?.data.products[product]?.q ?? 0);
      const goals = (await liveGoalRows(team, outletId, today, soldBy)).filter((g) => g.userId !== userId);
      const plan = planExpirySync({
        plan: ex.plan, cashiers: team, goals, soldBy, cap: clamp3(s.goalsPerShift), expiryCap: 2, reserveWeak: new Set(weak ? [userId] : []),
        budgetLeftKop: await uncommittedBudget(s, outletId, today, budget), minUnitKop: Number(s.expiryMinUnitKop),
      });
      expiry = plan.create.filter((c) => c.userId === userId).map((c) => c.draft);
    }
  }
  const drafts = composeGoals({ expiry, weak, generic, total: clamp3(s.goalsPerShift), expiryCap: 2, budgetKop: shiftBudget, minBonusKop: Number(s.minBonusKop), allow: SPOT_GOALS_ALLOWED(s) });
  const status = s.autoActivateGoals ? "ACTIVE" as const : "PROPOSED" as const;
  const goals = await db.$transaction(async (tx) => {
    await lockCashierDay(tx, userId, today);
    const existing = uniqueLiveGoals(await tx.coachGoal.findMany({ where: { userId, date }, orderBy: { createdAt: "asc" } }));
    const extras = await tx.coachGoal.findMany({ where: { userId, date, status: { in: ["ACTIVE", "PROPOSED"] }, id: { notIn: existing.map((g) => g.id) } }, select: { id: true } });
    if (extras.length) await tx.coachGoal.updateMany({ where: { id: { in: extras.map((g) => g.id) } }, data: { status: "DISABLED" } });
    if (existing.length && !force) return existing;
    if (force) await tx.coachGoal.updateMany({ where: { userId, date, status: { in: ["ACTIVE", "PROPOSED"] } }, data: { status: "DISABLED" } });
    if (drafts.length) {
      try {
        await tx.coachGoal.createMany({
          data: drafts.map((d) => ({ legalEntityId, outletId, userId, date, kind: d.kind, title: d.title, params: d.params as never, rewardKop: BigInt(d.rewardKop), status, reason: d.reason, dedupeKey: d.dedupeKey ?? null })),
          skipDuplicates: true,
        });
      } catch (e) {
        // Параллельный запрос успел вставить те же виды — читаем уже созданные.
        if ((e as { code?: string }).code !== "P2002") throw e;
      }
    }
    return uniqueLiveGoals(await tx.coachGoal.findMany({ where: { userId, date }, orderBy: { createdAt: "asc" } }));
  });
  if (!skipSync) await background(async () => { await syncOutletCoach(legalEntityId, outletId, userId, true); });
  return goals;
}

/**
 * Набор целей на день уже есть, а цели по слабому месту в нём нет (фичу включили посреди дня, слабое место нашлось позже):
 * добавляем её на свободное место или вместо самой дешёвой обычной цели. Если руководитель отключил цель, не возвращаем.
 */
async function addWeakGoalIfMissing(legalEntityId: string, userId: string, outletId: string, today: string, rows: GoalRow[], own: ShiftStat[], peers: ShiftStat[], s: SettingsRow, prof: ProfileRow): Promise<boolean> {
  if (!s.coachEnabled || !s.goalsWeakSpot || !prof.coachEnabled || !prof.active || rows.some((g) => g.kind === "WEAK_SPOT")) return false;
  const spot = await weakSpotToday({ legalEntityId, outletId, userId, today, own, peers, s, write: true });
  if (!spot.candidate) return false;
  const draft = spotGoalDraft(spot.candidate, weekday(today));
  const live = rows.filter((g) => g.status === "ACTIVE" || g.status === "PROPOSED");
  const total = clamp3(s.goalsPerShift);
  const kept = rows.filter((g) => g.status !== "DISABLED");
  let displace: GoalRow | null = null;
  if (kept.length >= total) {
    displace = live.filter((g) => ["PRODUCT_QTY", "AVG_CHECK", "RECEIPTS", "CATEGORY_REVENUE"].includes(g.kind)).sort((a, b) => Number(a.rewardKop) - Number(b.rewardKop))[0] ?? null;
    if (!displace) return false;
  }
  const budget = await Budget.load(s, [monthOf(today)]);
  if (draft.rewardKop > (await uncommittedBudget(s, outletId, today, budget)) + (displace ? Number(displace.rewardKop) : 0)) return false;
  const status = s.autoActivateGoals ? "ACTIVE" as const : "PROPOSED" as const;
  try {
    await db.$transaction(async (tx) => {
      await lockCashierDay(tx, userId, today);
      if (await tx.coachGoal.count({ where: { userId, date: parseDateOnly(today), kind: "WEAK_SPOT" } })) return;
      if (displace) await tx.coachGoal.update({ where: { id: displace.id }, data: { status: "DISABLED" } });
      await tx.coachGoal.create({ data: { legalEntityId, outletId, userId, date: parseDateOnly(today), kind: draft.kind, title: draft.title, params: draft.params as never, rewardKop: BigInt(draft.rewardKop), status, reason: draft.reason } });
    });
  } catch (e) {
    if ((e as { code?: string }).code !== "P2002") throw e;
  }
  return true;
}

const clamp3 = (n: number) => Math.min(3, Math.max(1, n));

// ───────────── Сроки годности: выдача и пересчёт целей на смену ─────────────

const lastSync = new Map<string, number>();

/**
 * Пересчитывает цели по срокам годности для всех, кто сейчас на смене точки: выдаёт недостающие, делит штуки поровну,
 * когда кассиров стало больше, и убирает самую слабую обычную цель, если нет места. Вызывается при открытии смены,
 * при заходе кассира в кассу или в «Мой заработок» (не чаще раза в полминуты на точку), для устойчивости — под блокировкой.
 */
export async function syncOutletCoach(legalEntityId: string, outletId: string, requesterId?: string | null, force = false): Promise<{ created: number; updated: number; disabled: number }> {
  const none = { created: 0, updated: 0, disabled: 0 };
  const now = Date.now();
  if (!force && now - (lastSync.get(outletId) ?? 0) < 30_000) return none;
  lastSync.set(outletId, now);
  const s = await earningSettings(legalEntityId);
  if (!s.coachEnabled) return none;
  const today = todayMsk();
  const date = parseDateOnly(today);
  if (!s.goalsExpiry) {
    const r = await db.coachGoal.updateMany({ where: { outletId, date, kind: "EXPIRY_SELL", status: { in: ["ACTIVE", "PROPOSED"] } }, data: { status: "DISABLED" } });
    return { ...none, disabled: r.count };
  }
  const team = await onShiftCashiers(legalEntityId, outletId, requesterId);
  if (!team.length) return none;
  // Кассирам смены без целей на сегодня выдаём полный набор (слабое место, обычные цели, сроки).
  const have = new Set((await db.coachGoal.findMany({ where: { userId: { in: team }, date, status: { not: "DISABLED" } }, select: { userId: true } })).map((g) => g.userId));
  for (const u of team.filter((x) => !have.has(x))) await prepareToday(legalEntityId, u, outletId);
  const ex = await outletExpiry(s, outletId, today);
  if (!ex.plan.length) return none;
  const live = await liveDay(team, today);
  const soldBy = (u: string, product: string) => Math.floor(live.get(u)?.data.products[product]?.q ?? 0);
  const budget = await Budget.load(s, [monthOf(today)]);
  const reserveWeak = new Set((await db.coachGoal.findMany({ where: { userId: { in: team }, date, kind: "WEAK_SPOT", status: { not: "DISABLED" } }, select: { userId: true } })).map((g) => g.userId));
  const status = s.autoActivateGoals ? "ACTIVE" as const : "PROPOSED" as const;
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"coach.expiry"}), hashtext(${`${outletId}:${today}`}))`;
    // Внутри транзакции читаем только через неё: на сервере пул из одного соединения, второе запрошенное под блокировкой зависло бы.
    const goals = await liveGoalRows(team, outletId, today, soldBy, tx);
    const left = Math.max(0, budget.left(monthOf(today), outletId) - num((await tx.coachGoal.aggregate({ where: { outletId, date, status: { in: ["ACTIVE", "PROPOSED"] } }, _sum: { rewardKop: true } }))._sum.rewardKop));
    const plan = planExpirySync({ plan: ex.plan, cashiers: team, goals, soldBy, cap: clamp3(s.goalsPerShift), expiryCap: 2, reserveWeak, budgetLeftKop: left, minUnitKop: Number(s.expiryMinUnitKop) });
    if (plan.disable.length) await tx.coachGoal.updateMany({ where: { id: { in: plan.disable } }, data: { status: "DISABLED" } });
    for (const u of plan.update) await tx.coachGoal.update({ where: { id: u.id }, data: { title: u.draft.title, params: u.draft.params as never, rewardKop: BigInt(u.draft.rewardKop), reason: u.draft.reason } });
    let created = 0;
    if (plan.create.length) {
      const r = await tx.coachGoal.createMany({
        data: plan.create.map((c) => ({ legalEntityId, outletId, userId: c.userId, date, kind: c.draft.kind, title: c.draft.title, params: c.draft.params as never, rewardKop: BigInt(c.draft.rewardKop), status, reason: c.draft.reason, dedupeKey: c.draft.dedupeKey ?? null })),
        skipDuplicates: true,
      });
      created = r.count;
    }
    return { created, updated: plan.update.length, disabled: plan.disable.length };
  });
}

/** Полный набор целей на сегодня для кассира: нужен при открытии смены, когда сам кассир ещё не открывал «Мой заработок». */
async function prepareToday(legalEntityId: string, userId: string, outletId: string) {
  const d = await loadEntity(legalEntityId, [userId], monthOf(todayMsk()));
  const prof = d.profiles.get(userId);
  if (!prof) return;
  const today = todayMsk();
  const own = d.stats.filter((x) => x.userId === userId);
  const peers = d.stats.filter((x) => x.userId !== userId && x.outletId === outletId && x.date >= addDays(today, -180));
  await ensureTodayGoals(legalEntityId, userId, outletId, own, peers, d.s, prof, false, true);
}

// ───────────── Сводка сотрудника ─────────────

interface EntityData {
  s: SettingsRow;
  profiles: Map<string, ProfileRow>;
  stats: ShiftStat[];
  entries: Awaited<ReturnType<typeof db.earningEntry.findMany>>;
  shifts: { userId: string; date: string; status: string }[];
  goals30: GoalRow[];
}

async function loadEntity(legalEntityId: string, userIds: string[], month: string, outletId?: string): Promise<EntityData> {
  const today = todayMsk();
  const [s, profs, statRows, entries, emps, goals30] = [
    await earningSettings(legalEntityId),
    await ensureProfiles(legalEntityId, userIds),
    await db.cashierShiftStat.findMany({ where: { legalEntityId, outletId, date: { gte: parseDateOnly(addDays(today, -400)) } }, orderBy: { date: "asc" } }),
    await db.earningEntry.findMany({ where: { legalEntityId, outletId, month }, orderBy: [{ date: "desc" }, { createdAt: "desc" }] }),
    await db.employee.findMany({ where: { userId: { in: userIds } }, select: { userId: true, shifts: { where: { outletId, date: { gte: parseDateOnly(`${month}-01`), lte: parseDateOnly(endOfMonth(`${month}-01`)) } }, select: { date: true, status: true } } } }),
    await db.coachGoal.findMany({ where: { legalEntityId, outletId, date: { gte: parseDateOnly(addDays(today, -30)) } } }),
  ];
  return {
    s, profiles: new Map(profs.map((p) => [p.userId, p])), stats: statRows.map(toStat), entries,
    shifts: emps.flatMap((e) => e.shifts.map((x) => ({ userId: e.userId!, date: toDateOnly(x.date)!, status: x.status }))),
    goals30,
  };
}

function summarize(d: EntityData, userId: string, month: string, live: { revenueKop: number } | null) {
  const today = todayMsk();
  const prof = d.profiles.get(userId)!;
  const current = month === monthOf(today);
  const dim = daysIn(month);
  const dayOfMonth = current ? Number(today.slice(8, 10)) : month < monthOf(today) ? dim : 0;
  const mine = d.entries.filter((e) => e.userId === userId);
  const sum = (kinds: string[], status: string[] = ["CONFIRMED"]) => mine.filter((e) => kinds.includes(e.kind) && status.includes(e.status)).reduce((a, e) => a + num(e.amountKop), 0);
  const posDates = new Set(d.stats.filter((x) => x.userId === userId && x.date.startsWith(month)).map((x) => x.date));
  const shiftDone = d.shifts.filter((x) => x.userId === userId && x.status === "DONE").map((x) => x.date);
  for (const x of shiftDone) posDates.add(x);
  if (current && live && live.revenueKop > 0) posDates.add(today);
  const shiftsWorked = posDates.size;
  const planned = d.shifts.filter((x) => x.userId === userId && x.status === "PLANNED" && x.date > today).length;
  const breakdown = {
    normKop: sum(["NORM", "NORM_TIER"]), goalsKop: sum(["GOAL"]), tasksKop: sum(["TASK"]), metricsKop: sum(["METRIC"]),
    penaltiesKop: -sum(["PENALTY"]), adjustKop: sum(["ADJUST"]), pendingKop: sum(["TASK", "METRIC"], ["PENDING"]),
    // Оплата доставок и подтверждённые чаевые — не бонусы (бюджет мотивации не тратят), но входят в «Заработано» (QA11-BUG-9).
    deliveryKop: sum(["DELIVERY_SHIFT", "DELIVERY_ORDER", "DELIVERY_KM"]), tipsKop: sum(["TIP"]),
  };
  const bonuses = breakdown.normKop + breakdown.goalsKop + breakdown.tasksKop + breakdown.metricsKop + breakdown.adjustKop + breakdown.penaltiesKop;
  const myGoals = d.goals30.filter((g) => g.userId === userId && g.status !== "DISABLED" && g.status !== "PROPOSED");
  const goalDays = new Set(myGoals.map((g) => toDateOnly(g.date))).size;
  const potential = goalDays ? myGoals.reduce((a, g) => a + Number(g.rewardKop), 0) / goalDays : 0;
  const achieved = myGoals.filter((g) => g.status === "ACHIEVED").reduce((a, g) => a + Number(g.rewardKop), 0);
  const settled = myGoals.filter((g) => g.status === "ACHIEVED" || g.status === "MISSED").reduce((a, g) => a + Number(g.rewardKop), 0);
  const activeProfiles = [...d.profiles.values()].filter((p) => p.active).length || 1;
  const usedMonth = d.entries.filter((e) => (BONUS_KINDS as readonly string[]).includes(e.kind) && e.status !== "REJECTED").reduce((a, e) => a + num(e.amountKop), 0);
  const budgetLeft = Math.max(0, Number(d.s.monthlyBudgetKop) - usedMonth);
  const fc = forecastMonth({
    base: { payMode: prof.payMode, baseKop: Number(prof.baseKop) }, shiftsWorked, shiftsPlannedLeft: planned || null, plannedShiftsMonth: prof.plannedShifts,
    dayOfMonth: Math.max(dayOfMonth, 1), daysInMonth: dim, bonusesKop: bonuses, goalPotentialPerShiftKop: current ? Math.round(potential) : 0,
    goalHitRate: settled ? achieved / settled : 0, budgetLeftKop: current ? Math.round(budgetLeft / activeProfiles) : 0,
    extraEarnedKop: breakdown.deliveryKop + breakdown.tipsKop,
  });
  return { profile: prof, breakdown, bonusesKop: bonuses, shiftsWorked, forecast: fc, entries: mine };
}

function profileDto(p: ProfileRow) {
  return serialize({ payMode: p.payMode, baseKop: p.baseKop, plannedShifts: p.plannedShifts, outletId: p.outletId, normEnabled: p.normEnabled, normBonusKop: p.normBonusKop, tierPctBp: p.tierPctBp, tierBonusKop: p.tierBonusKop, normOverrideKop: p.normOverrideKop, coachEnabled: p.coachEnabled, active: p.active });
}
function settingsDto(s: SettingsRow) {
  return serialize({ monthlyBudgetKop: s.monthlyBudgetKop, outletBudgets: s.outletBudgets, minBonusKop: s.minBonusKop, maxBonusKop: s.maxBonusKop, normUpliftBp: s.normUpliftBp, defaultNormKop: s.defaultNormKop, goalsPerShift: s.goalsPerShift, goalRewardKop: s.goalRewardKop, autoActivateGoals: s.autoActivateGoals, coachEnabled: s.coachEnabled, metricRewards: s.metricRewards, goalsWeakSpot: s.goalsWeakSpot, goalsExpiry: s.goalsExpiry, goalsGeneric: s.goalsGeneric, expiryHorizonDays: s.expiryHorizonDays, expiryCategoryDays: s.expiryCategoryDays, expiryBonusShareBp: s.expiryBonusShareBp, expiryMinUnitKop: s.expiryMinUnitKop, expiryMaxUnitKop: s.expiryMaxUnitKop, weakSpotStreak: s.weakSpotStreak });
}
function goalDto(g: GoalRow & { reason?: string | null; progress?: unknown }, live?: { revenueKop: number; receipts: number; data: ShiftData } | null) {
  // Цели сегодняшнего дня всегда показывают живой счёт по всем чекам кассира за день (в том числе после закрытия смены).
  const isToday = toDateOnly(g.date) === todayMsk();
  const liveProg = isToday && g.status !== "DISABLED" && g.status !== "MISSED" ? goalProgress(g.kind as GoalKind, g.params as GoalParams, live ?? { revenueKop: 0, receipts: 0, data: emptyShiftData() }) : null;
  const prog = liveProg ? (g.status === "ACHIEVED" ? { ...liveProg, done: true, pct: 100 } : liveProg) : (g.progress as ReturnType<typeof goalProgress> | null);
  const p = g.params as unknown as GoalParams;
  const until = g.kind === "EXPIRY_SELL" ? p.until ?? null : null;
  return { id: g.id, kind: g.kind, title: g.title, rewardKop: Number(g.rewardKop), status: g.status, date: toDateOnly(g.date), reason: g.reason ?? null, dedupeKey: (g as { dedupeKey?: string | null }).dedupeKey ?? null, params: g.params, progress: prog, until, untilLabel: until ? ruDate(until) : null };
}

/** Общие расчёты для страницы сотрудника и виджета кассы. */
async function personal(ctx: AuthCtx, opts: { full: boolean }) {
  assertPerm(ctx, "earnings.own");
  if (NO_EARNINGS_ROLES.includes(ctx.user.role)) throw forbidden("Раздел «Мой заработок» — для сотрудников");
  const userId = ctx.user.id;
  const legalEntityId = await userEntity(userId, ctx.legalEntityIds);
  await syncEarnings(legalEntityId);
  const today = todayMsk();
  const month = monthOf(today);
  const d = await loadEntity(legalEntityId, [userId], month);
  const prof = d.profiles.get(userId)!;
  const own = d.stats.filter((x) => x.userId === userId);
  const outletId = await cashierOutlet(userId, legalEntityId, prof, own, ctx.terminal?.outletId);
  const peers = d.stats.filter((x) => x.userId !== userId && x.outletId === outletId && x.date >= addDays(today, -180));
  // Кассир по роли, а не по текущей сессии: вне кассы точки право pos.use у рядовых снимается, но «Сегодня» в кабинете нужно.
  const roleUser = await db.user.findUnique({ where: { id: userId }, select: { permissions: true } });
  const cashier = ctx.permissions.has("pos.use") || resolvePermissions(ctx.user.role as RoleCode, roleUser?.permissions ?? []).has("pos.use");
  const live = cashier ? (await liveDay([userId], today)).get(userId) ?? { revenueKop: 0, receipts: 0, data: emptyShiftData() } : null;
  const norm = cashier && outletId ? computeNorm({ own: own.filter((x) => x.date < today), peers, date: today, outletId, upliftBp: d.s.normUpliftBp, defaultNormKop: Number(d.s.defaultNormKop), overrideKop: prof.normOverrideKop == null ? null : Number(prof.normOverrideKop) }) : null;
  const goals = cashier && outletId ? await ensureTodayGoals(legalEntityId, userId, outletId, own, peers, d.s, prof) : [];
  const sm = summarize(d, userId, month, live);
  const todayEntries = sm.entries.filter((e) => toDateOnly(e.date) === today && e.status === "CONFIRMED").reduce((a, e) => a + num(e.amountKop), 0);
  const nb = norm && live && prof.normEnabled ? normBonus(live.revenueKop, norm.normKop, { normBonusKop: Number(prof.normBonusKop), tierPctBp: prof.tierPctBp, tierBonusKop: Number(prof.tierBonusKop) }) : null;
  const goalDtos = uniqueLiveGoals(goals.filter((g) => g.status !== "DISABLED")).map((g) => goalDto(g, live));
  const goalsDone = goalDtos.filter((g) => g.status === "ACTIVE" && g.progress).reduce((a, g) => a + goalPayout(g.kind as GoalKind, g.params as GoalParams, g.rewardKop, g.progress!), 0);
  const todayBlock = cashier && norm ? {
    date: today, revenueKop: live?.revenueKop ?? 0, receipts: live?.receipts ?? 0, normKop: norm.normKop, leftToNormKop: Math.max(0, norm.normKop - (live?.revenueKop ?? 0)),
    tierLineKop: Math.round(norm.normKop * (1 + prof.tierPctBp / 10_000)), coldStart: norm.coldStart, normExplain: norm.explain, normOverridden: norm.overridden,
    normBonusKop: Number(prof.normBonusKop), tierBonusKop: Number(prof.tierBonusKop), normEnabled: prof.normEnabled,
    /** Уже начислено сегодня (по закрытым сменам). */
    earnedKop: todayEntries,
    /** Будет начислено при закрытии смены, если ничего не изменится. */
    onCloseKop: (nb?.total ?? 0) + goalsDone,
    goals: goalDtos,
  } : null;
  if (!opts.full) return { today: todayBlock, name: ctx.user.name };

  const weakSpots = await weakSpotsBlock({ legalEntityId, outletId, userId, today, own, peers, s: d.s, cashier });
  const prof2 = buildProfile(own, d.stats.filter((x) => x.userId !== userId && x.outletId === outletId && x.date >= addDays(today, -180)));
  const summary = await coachSummary(prof, prof2, ctx.user.name.split(" ")[0]);
  const recapRows = await db.cashierShiftStat.findMany({ where: { userId, normKop: { not: null } }, orderBy: { date: "desc" }, take: 7 });
  for (const r of recapRows) await enrichStoredRecap(r);
  const recaps = recapRows.map((r) => ({ date: toDateOnly(r.date), demo: r.demo, revenueKop: Number(r.revenueKop), normKop: num(r.normKop), recap: r.recap }));
  const tasks = await db.workTask.findMany({ where: { assigneeId: userId, rewardKop: { not: null } }, orderBy: [{ status: "asc" }, { dueDate: "asc" }], take: 20 });
  const metrics = metricsForRole(ctx.user.role).map((m) => { const r = metricReward(d.s, m.key); return { ...m, enabled: r.enabled, rewardKop: r.rewardKop, countMonth: sm.entries.filter((e) => e.kind === "METRIC" && e.sourceType === m.key).length }; });
  return {
    name: ctx.user.name, role: ctx.user.role, month, cashier, demo: isDemo(),
    pay: profileDto(prof),
    earnedKop: sm.forecast.earnedKop, baseKop: sm.forecast.baseKop, forecastKop: sm.forecast.forecastKop, possibleKop: sm.forecast.possibleKop, shiftsLeft: sm.forecast.shiftsLeft,
    shiftsWorked: sm.shiftsWorked, breakdown: sm.breakdown,
    today: todayBlock, weakSpots,
    coach: { ...summary, coldStart: prof2.coldStart, shifts: prof2.shifts, strengths: prof2.strengths, weaknesses: prof2.weaknesses, byWeekday: prof2.byWeekday, byWindow: prof2.byWindow, peerByWindow: prof2.peerByWindow, avgRevenueKop: prof2.avgRevenueKop, avgCheckKop: prof2.avgCheckKop, receiptsPerShift: prof2.receiptsPerShift, enabled: d.s.coachEnabled && prof.coachEnabled },
    recaps,
    entries: serialize(sm.entries.slice(0, 30).map((e) => ({ id: e.id, date: e.date, kind: e.kind, amountKop: e.amountKop, title: e.title, status: e.status, note: e.note, demo: e.demo }))),
    tasks: serialize(tasks.map((t) => ({ id: t.id, title: t.title, status: t.status, dueDate: t.dueDate, rewardKop: t.rewardKop, rewardStatus: t.rewardStatus }))),
    metrics,
  };
}

const spotView = (c: SpotCandidate) => ({
  key: c.key, metric: c.metric, label: SPOT_META[c.metric].label, window: c.window, windowLabel: SPOT_WINDOW_ADV[c.window],
  mine: formatSpot(c.metric, c.mine), peer: formatSpot(c.metric, c.peer), target: formatSpot(c.metric, c.target), effectKop: c.effectKop, rewardKop: c.rewardKop,
});

/**
 * Блок «Мои слабые места / рост». Тон поддерживающий: одно слабое место за раз, у коллег — только общий уровень без имён.
 * Данные и числа считает код, пересказ — шаблон.
 */
async function weakSpotsBlock(a: { legalEntityId: string; outletId: string | null; userId: string; today: string; own: ShiftStat[]; peers: ShiftStat[]; s: SettingsRow; cashier: boolean }) {
  const base = { enabled: a.s.goalsWeakSpot && a.s.coachEnabled, ready: false, shiftsWithData: a.own.filter((x) => x.data.q && Object.keys(x.data.q).length).length, focus: null as null | Record<string, unknown>, next: [] as ReturnType<typeof spotView>[], mastered: [] as Record<string, unknown>[], tip: "" };
  if (!a.cashier || !a.outletId) return { ...base, tip: "Слабые места считаются по чекам кассы. Они появятся, когда вы начнёте работать на кассе." };
  if (!base.enabled) return { ...base, tip: "Руководитель отключил задачи по слабым местам." };
  const spot = await weakSpotToday({ legalEntityId: a.legalEntityId, outletId: a.outletId, userId: a.userId, today: a.today, own: a.own, peers: a.peers, s: a.s, write: true });
  const ready = base.shiftsWithData >= 5;
  const mastered = spot.past.filter((r) => r.status === "MASTERED").map((r) => {
    const m = r.metric as SpotMetric;
    const last = Array.isArray(r.history) ? (r.history as { value: number }[]).at(-1)?.value : undefined;
    return { key: spotKey(r.metric, r.window), label: SPOT_META[m]?.label ?? r.metric, windowLabel: SPOT_WINDOW_ADV[r.window as "morning"] ?? r.window, masteredOn: r.masteredOn ? toDateOnly(r.masteredOn) : null, from: formatSpot(m, r.baseline), to: formatSpot(m, last ?? r.threshold) };
  }).slice(-5).reverse();
  let focus: Record<string, unknown> | null = null;
  if (spot.focus) {
    const f = spot.focus, m = f.metric as SpotMetric;
    const hist = (Array.isArray(f.history) ? f.history as { date: string; value: number }[] : []).map((h) => ({ date: h.date, value: formatSpot(m, h.value), hit: SPOT_META[m].down ? h.value <= f.threshold + 1e-9 : h.value >= f.threshold - 1e-9 }));
    const cand = spot.candidate;
    focus = {
      ...(cand ? spotView(cand) : { key: spotKey(f.metric, f.window), metric: f.metric, label: SPOT_META[m].label, window: f.window, windowLabel: SPOT_WINDOW_ADV[f.window as "morning"], mine: formatSpot(m, f.baseline), peer: formatSpot(m, f.reference), target: formatSpot(m, f.threshold), effectKop: 0, rewardKop: 0 }),
      why: cand ? spotGoalDraft(cand, weekday(a.today)).reason : null,
      baseline: formatSpot(m, f.baseline), threshold: formatSpot(m, f.threshold), reference: formatSpot(m, f.reference),
      streak: f.streak, streakNeeded: a.s.weakSpotStreak, tracked: f.tracked, startedOn: toDateOnly(f.startedOn), history: hist, down: SPOT_META[m].down,
    };
  }
  const next = spot.candidates.filter((c) => !spot.focus || c.key !== spotKey(spot.focus.metric, spot.focus.window)).slice(0, 2).map(spotView);
  const tip = !ready
    ? "Пока мало чеков, чтобы честно сравнить вас с коллегами. Через несколько смен здесь появится один показатель, который стоит подтянуть."
    : focus
      ? "Сейчас работаем над одним показателем — остальное у вас идёт хорошо. Когда он закрепится на несколько смен подряд, коуч перейдёт к следующему."
      : mastered.length ? "Вы подтянули всё, что находил коуч. Новые задачи появятся, если что-то просядет." : "Явных слабых мест нет — так держать.";
  return { ...base, ready, focus, next, mastered, tip };
}

async function coachSummary(prof: ProfileRow, p: Profile, firstName: string) {
  const cached = prof.coachSummary as { text: string; usedModel: boolean; at: string; shifts: number } | null;
  const today = todayMsk();
  if (cached && cached.shifts === p.shifts && cached.at === today && cached.usedModel) return { text: cached.text, usedModel: true };
  const template = profileText(p, firstName);
  if (p.coldStart) {
    if (!cached || cached.at !== today || cached.shifts !== p.shifts) {
      await db.earningProfile.update({ where: { id: prof.id }, data: { coachSummary: { text: template, usedModel: false, at: today, shifts: p.shifts } } });
    }
    return { text: template, usedModel: false };
  }
  const w = await coachWording(template, readableCoachFacts({ strengths: p.strengths, weaknesses: p.weaknesses, avgRevenueKop: p.avgRevenueKop, avgCheckKop: p.avgCheckKop, shifts: p.shifts }), async (text) => {
    await db.earningProfile.update({ where: { id: prof.id }, data: { coachSummary: { text, usedModel: true, at: today, shifts: p.shifts } } });
  });
  if (!cached || cached.at !== today || cached.shifts !== p.shifts || (w.usedModel && !cached.usedModel)) {
    await db.earningProfile.update({ where: { id: prof.id }, data: { coachSummary: { text: w.text, usedModel: w.usedModel, at: today, shifts: p.shifts } } });
  }
  return cached && !w.usedModel && cached.at === today && cached.shifts === p.shifts ? { text: cached.text, usedModel: cached.usedModel } : w;
}

export type MyEarnings = Extract<Awaited<ReturnType<typeof personal>>, { coach: unknown }>;
export async function myEarnings(ctx: AuthCtx): Promise<MyEarnings> {
  return (await personal(ctx, { full: true })) as MyEarnings;
}
/** Компактный блок для кассы: норма, прогресс, цели смены. */
export async function myToday(ctx: AuthCtx) {
  if (!can(ctx, "earnings.own") || NO_EARNINGS_ROLES.includes(ctx.user.role)) {
    return { today: null, name: ctx?.user.name ?? "", note: `Норма и цели коуча — у сотрудников. Сейчас за кассой ${ctx?.user.name ?? "руководитель"}: эти чеки в цели продавцов не идут. Чтобы считались цели продавца — «Сменить» и его PIN.` };
  }
  return personal(ctx, { full: false });
}

// ───────────── Руководитель ─────────────

async function managerScope(ctx: AuthCtx) {
  assertPerm(ctx, "earnings.manage");
  const point = await assignedOutlet(ctx);
  const legalEntityId = point?.legalEntityId ?? ctx.legalEntityIds[0];
  if (!legalEntityId) throw forbidden("Нет доступа к юрлицу");
  return { legalEntityId, outletId: point?.id };
}

async function managerEntity(ctx: AuthCtx) {
  const scope = await managerScope(ctx);
  if (scope.outletId) throw forbidden("Это действие доступно только руководству по всей компании");
  return scope.legalEntityId;
}

// ───────────── Отчёты руководителя ─────────────

type ExpiryOutletView = {
  outletId: string; outlet: string;
  items: { itemId: string; product: string; unit: string; until: string; untilLabel: string; daysLeft: number; onHand: number; riskUnits: number; todayUnits: number; assignedUnits: number; soldUnits: number; unitBonusKop: number; unitCostKop: number }[];
  markdown: (MarkdownSuggestion & { untilLabel: string })[];
};

/**
 * «Спасено от списания»: проданные до срока штуки по целям коуча (не больше цели), их себестоимость, выплаченные бонусы и итог;
 * что истекает сейчас, кому выдано и что предлагаем уценить. Сегодняшние цели считаются по живым чекам.
 */
async function expiryReport(legalEntityId: string, month: string, outlets: { id: string; name: string }[], s: SettingsRow, today: string, names: Map<string, string>, live: Map<string, { data: ShiftData }>, outletId?: string) {
  const from = parseDateOnly(`${month}-01`), to = parseDateOnly(endOfMonth(`${month}-01`));
  const goals = await db.coachGoal.findMany({ where: { legalEntityId, outletId, kind: "EXPIRY_SELL", date: { gte: from, lte: to }, status: { in: ["ACTIVE", "ACHIEVED", "MISSED"] } } });
  const entries = goals.length ? await db.earningEntry.findMany({ where: { sourceType: "coach-goal", sourceId: { in: goals.map((g) => g.id) }, status: { not: "REJECTED" } }, select: { sourceId: true, amountKop: true } }) : [];
  const paid = new Map<string, number>();
  for (const e of entries) paid.set(e.sourceId!, (paid.get(e.sourceId!) ?? 0) + num(e.amountKop));
  const rows = goals.map((g) => {
    const p = g.params as unknown as GoalParams;
    const isToday = toDateOnly(g.date) === today;
    const prog = isToday ? goalProgress("EXPIRY_SELL", p, { revenueKop: 0, receipts: 0, data: live.get(g.userId)?.data ?? emptyShiftData() }) : (g.progress as { current?: number } | null);
    const sold = Math.max(0, (prog as { current?: number } | null)?.current ?? 0);
    return { g, p, sold, row: { status: g.status, sold, target: p.target, unitCostKop: p.unitCostKop ?? 0, unitBonusKop: p.unitBonusKop ?? 0, paidKop: paid.get(g.id) ?? 0 }, isToday };
  });
  const sum = savedSummary(rows.map((r) => r.row));
  // Бонусы за сегодняшние цели ещё не выплачены — показываем ожидаемую сумму отдельно.
  const pendingKop = rows.filter((r) => r.isToday && r.g.status === "ACTIVE").reduce((a, r) => a + Math.min(r.sold, r.p.target) * (r.p.unitBonusKop ?? 0), 0);
  const byItem = new Map<string, { product: string; units: number; costKop: number; bonusesKop: number }>();
  for (const r of rows) {
    const k = r.p.itemId ?? r.p.product ?? r.g.id;
    const cur = byItem.get(k) ?? { product: r.p.product ?? "—", units: 0, costKop: 0, bonusesKop: 0 };
    const u = Math.min(r.sold, r.p.target);
    cur.units += u; cur.costKop += u * (r.p.unitCostKop ?? 0); cur.bonusesKop += r.row.paidKop;
    byItem.set(k, cur);
  }
  const todayGoals = rows.filter((r) => r.isToday);
  const outletViews: ExpiryOutletView[] = [];
  for (const o of outlets) {
    const ex: OutletExpiry = await outletExpiry(s, o.id, today);
    if (!ex.plan.length && !ex.markdown.length) continue;
    const mine = todayGoals.filter((r) => r.g.outletId === o.id);
    outletViews.push({
      outletId: o.id, outlet: o.name,
      items: ex.plan.map((it: ExpiryPlanItem) => {
        const gs = mine.filter((r) => r.p.itemId === it.itemId);
        return { itemId: it.itemId, product: it.product, unit: it.unit, until: it.until, untilLabel: ruDate(it.until), daysLeft: it.daysAvail - 1, onHand: it.onHandUnits, riskUnits: it.riskUnits, todayUnits: it.todayUnits, assignedUnits: gs.reduce((a, r) => a + r.p.target, 0), soldUnits: gs.reduce((a, r) => a + r.sold, 0), unitBonusKop: it.unitBonusKop, unitCostKop: it.unitCostKop };
      }),
      markdown: ex.markdown.map((m) => ({ ...m, untilLabel: ruDate(m.until) })),
    });
  }
  return {
    month,
    saved: { ...sum, pendingKop, netAfterPendingKop: sum.costKop - sum.bonusesKop - pendingKop },
    byItem: [...byItem.values()].sort((a, b) => b.costKop - a.costKop).slice(0, 10),
    outlets: outletViews,
    assigned: todayGoals.map((r) => ({ userId: r.g.userId, userName: names.get(r.g.userId) ?? "—", product: r.p.product ?? "", target: r.p.target, sold: r.sold, status: r.g.status })),
  };
}

/** Слабые места команды: у каждого кассира — его активный показатель, значение против коллег (руководителю — с именами). */
async function teamWeakSpots(legalEntityId: string, d: EntityData, users: { id: string; name: string }[], today: string, outletId?: string) {
  const active = await db.coachWeakSpot.findMany({ where: { legalEntityId, outletId, status: "ACTIVE" } });
  const names = new Map(users.map((u) => [u.id, u.name]));
  const out = new Map<string, Record<string, unknown>>();
  for (const sp of active) {
    const m = sp.metric as SpotMetric;
    if (!SPOT_META[m]) continue;
    const w = sp.window as "morning" | "day" | "evening";
    const recent = d.stats.filter((x) => x.outletId === sp.outletId && x.date >= addDays(today, -180));
    const mine = spotValue(m, recent.filter((x) => x.userId === sp.userId), w);
    const peers = [...new Set(recent.filter((x) => x.userId !== sp.userId).map((x) => x.userId))].map((id) => ({ id, v: spotValue(m, recent.filter((x) => x.userId === id), w) })).filter((x) => x.v && x.v.n >= SPOT_META[m].minShift * 3);
    out.set(sp.userId, {
      metric: sp.metric, label: SPOT_META[m].label, window: sp.window, windowLabel: SPOT_WINDOW_ADV[w], mine: mine ? formatSpot(m, mine.value) : null,
      baseline: formatSpot(m, sp.baseline), threshold: formatSpot(m, sp.threshold), streak: sp.streak, streakNeeded: d.s.weakSpotStreak, tracked: sp.tracked, startedOn: toDateOnly(sp.startedOn),
      peers: peers.map((p) => ({ name: names.get(p.id) ?? "—", value: formatSpot(m, p.v!.value) })),
    });
  }
  const mastered = await db.coachWeakSpot.findMany({ where: { legalEntityId, outletId, status: "MASTERED", masteredOn: { gte: parseDateOnly(addDays(today, -60)) } }, orderBy: { masteredOn: "desc" }, take: 10 });
  return { byUser: out, mastered: mastered.map((r) => ({ userName: names.get(r.userId) ?? "—", label: SPOT_META[r.metric as SpotMetric]?.label ?? r.metric, windowLabel: SPOT_WINDOW_ADV[r.window as "morning"] ?? r.window, masteredOn: toDateOnly(r.masteredOn!), from: formatSpot(r.metric as SpotMetric, r.baseline), to: formatSpot(r.metric as SpotMetric, r.threshold) })) };
}

export async function teamEarnings(ctx: AuthCtx, monthArg?: string | null) {
  const { legalEntityId, outletId: ownOutlet } = await managerScope(ctx);
  if (!ownOutlet) await syncEarnings(legalEntityId);
  const today = todayMsk();
  const month = monthArg && /^\d{4}-\d{2}$/.test(monthArg) && monthArg <= monthOf(today) ? monthArg : monthOf(today);
  const users = await teamUsers(legalEntityId, ownOutlet);
  const d = await loadEntity(legalEntityId, users.map((u) => u.id), month, ownOutlet);
  const live = month === monthOf(today) ? await liveDay(users.map((u) => u.id), today, ownOutlet) : new Map();
  const outlets = await db.outlet.findMany({ where: { legalEntityId, id: ownOutlet }, select: { id: true, name: true }, orderBy: { createdAt: "asc" } });
  const perms = await db.user.findMany({ where: { id: { in: users.map((u) => u.id) } }, select: { id: true, role: true, permissions: true } });
  const posUsers = new Set(perms.filter((u) => resolvePermissions(u.role as RoleCode, u.permissions).has("pos.use")).map((u) => u.id));
  const rows = [];
  for (const u of users) {
    const sm = summarize(d, u.id, month, live.get(u.id) ?? null);
    const own = d.stats.filter((x) => x.userId === u.id);
    const outletId = ownOutlet ?? sm.profile.outletId ?? (own.length ? own[own.length - 1].outletId : outlets[0]?.id ?? null);
    const peers = d.stats.filter((x) => x.userId !== u.id && x.outletId === outletId && x.date >= addDays(today, -180));
    const norm = posUsers.has(u.id) && outletId ? computeNorm({ own: own.filter((x) => x.date < today), peers, date: today, outletId, upliftBp: d.s.normUpliftBp, defaultNormKop: Number(d.s.defaultNormKop), overrideKop: sm.profile.normOverrideKop == null ? null : Number(sm.profile.normOverrideKop) }) : null;
    const revenueMonth = own.filter((x) => x.date.startsWith(month)).reduce((a, x) => a + x.revenueKop, 0) + (month === monthOf(today) && !own.some((x) => x.date === today) ? live.get(u.id)?.revenueKop ?? 0 : 0);
    rows.push({
      userId: u.id, name: u.name, role: u.role, cashier: posUsers.has(u.id), pay: profileDto(ownOutlet ? { ...sm.profile, outletId: ownOutlet } : sm.profile),
      shiftsWorked: sm.shiftsWorked, earnedKop: sm.forecast.earnedKop, baseKop: sm.forecast.baseKop, bonusesKop: sm.bonusesKop, forecastKop: sm.forecast.forecastKop,
      breakdown: sm.breakdown, revenueMonthKop: revenueMonth, historyShifts: own.length,
      norm: norm ? { normKop: norm.normKop, coldStart: norm.coldStart, overridden: norm.overridden, explain: norm.explain, usualKop: norm.usualKop } : null,
      todayRevenueKop: live.get(u.id)?.revenueKop ?? 0,
      weak: null as Record<string, unknown> | null,
    });
  }
  const used = d.entries.filter((e) => (BONUS_KINDS as readonly string[]).includes(e.kind) && e.status !== "REJECTED").reduce((a, e) => a + num(e.amountKop), 0);
  const byKind = Object.fromEntries(BONUS_KINDS.map((k) => [k, d.entries.filter((e) => e.kind === k && e.status !== "REJECTED").reduce((a, e) => a + num(e.amountKop), 0)])) as Record<BonusKind, number>;
  const revenue = d.stats.filter((x) => x.date.startsWith(month)).reduce((a, x) => a + x.revenueKop, 0) + [...live.values()].reduce((a, x) => a + x.revenueKop, 0) * (month === monthOf(today) ? 1 : 0);
  const goalsWhere = { legalEntityId, outletId: ownOutlet, date: { gte: parseDateOnly(today) } };
  const goals = await db.coachGoal.findMany({ where: goalsWhere, orderBy: [{ date: "asc" }, { createdAt: "asc" }] });
  const pendingTasks = await db.workTask.findMany({ where: { rewardStatus: "PENDING", outletId: ownOutlet, ...(ownOutlet ? { assigneeId: { in: users.map((u) => u.id) } } : {}) }, include: { assignee: { select: { id: true, name: true } } }, orderBy: { completedAt: "asc" } });
  const sheet = ownOutlet || (!can(ctx, "staff.pay") && !can(ctx, "finance.edit")) ? null : await db.payrollSheet.findUnique({ where: { legalEntityId_month: { legalEntityId, month } } });
  const names = new Map(users.map((u) => [u.id, u.name]));
  const weak = await teamWeakSpots(legalEntityId, d, users, today, ownOutlet);
  for (const r of rows) r.weak = weak.byUser.get(r.userId) ?? null;
  const expiry = await expiryReport(legalEntityId, month, outlets, d.s, today, names, live, ownOutlet);
  const pointBudget = ownOutlet ? Number((d.s.outletBudgets as Record<string, number> | null)?.[ownOutlet] ?? 0) : Number(d.s.monthlyBudgetKop);
  const settings = settingsDto(d.s);
  if (ownOutlet) {
    settings.monthlyBudgetKop = pointBudget;
    settings.outletBudgets = pointBudget > 0 ? { [ownOutlet]: pointBudget } : {};
  }
  return {
    month, today, demo: isDemo(), outlets, settings, metrics: ROLE_METRICS, expiry, weakMastered: weak.mastered,
    budget: { budgetKop: pointBudget, usedKop: used, leftKop: Math.max(0, pointBudget - used), byKind, revenueKop: revenue, bonusShareBp: revenue ? Math.round((used / revenue) * 10_000) : null },
    rows,
    goals: uniqueLiveGoals(goals).map((g) => ({ ...goalDto(g, live.get(g.userId) ?? null), userId: g.userId, userName: names.get(g.userId) ?? "—" })),
    pendingTasks: serialize(pendingTasks.map((t) => ({ id: t.id, title: t.title, rewardKop: t.rewardKop, metricKey: t.metricKey, completedAt: t.completedAt, assignee: t.assignee }))),
    adjustments: serialize(d.entries.filter((e) => e.kind === "PENALTY" || e.kind === "ADJUST").map((e) => ({ id: e.id, userId: e.userId, userName: names.get(e.userId) ?? "—", kind: e.kind, amountKop: e.amountKop, title: e.title, date: e.date }))),
    payroll: sheet ? serialize({ id: sheet.id, status: sheet.status, totalKop: sheet.totalKop, approvedAt: sheet.approvedAt, transactionId: sheet.transactionId }) : null,
  };
}

export async function updateSettings(ctx: AuthCtx, input: z.infer<typeof earningSettingsSchema>) {
  const legalEntityId = await managerEntity(ctx);
  const before = await earningSettings(legalEntityId);
  const min = input.minBonusKop ?? Number(before.minBonusKop), max = input.maxBonusKop ?? Number(before.maxBonusKop);
  if (min > max) throw badRequest("Минимальный бонус больше максимального");
  const data: Prisma.EarningSettingsUpdateInput = { updatedById: ctx.user.id };
  for (const k of ["monthlyBudgetKop", "minBonusKop", "maxBonusKop", "defaultNormKop", "goalRewardKop", "expiryMinUnitKop", "expiryMaxUnitKop"] as const) if (input[k] !== undefined) data[k] = BigInt(input[k]!);
  for (const k of ["normUpliftBp", "goalsPerShift", "autoActivateGoals", "coachEnabled", "goalsWeakSpot", "goalsExpiry", "goalsGeneric", "expiryHorizonDays", "expiryBonusShareBp", "weakSpotStreak"] as const) if (input[k] !== undefined) (data as Record<string, unknown>)[k] = input[k];
  if (input.outletBudgets !== undefined) data.outletBudgets = (input.outletBudgets ?? null) as never;
  if (input.metricRewards !== undefined) data.metricRewards = (input.metricRewards ?? null) as never;
  if (input.expiryCategoryDays !== undefined) data.expiryCategoryDays = (input.expiryCategoryDays ?? null) as never;
  const after = await db.earningSettings.update({ where: { legalEntityId }, data });
  await audit(ctx, "earnings.settings", "earnings", legalEntityId, { summary: "Правила мотивации", before, after });
  return settingsDto(after);
}

async function assertTeamUser(ctx: AuthCtx, userId: string) {
  const legalEntityId = await managerEntity(ctx);
  const u = await db.user.findUnique({ where: { id: userId }, include: { memberships: true } });
  if (!u || NO_EARNINGS_ROLES.includes(u.role)) throw notFound("Сотрудник не найден");
  if (u.memberships.length && !u.memberships.some((m) => ctx.legalEntityIds.includes(m.legalEntityId))) throw forbidden("Сотрудник другого юрлица");
  return { legalEntityId, user: u };
}

export async function updateProfile(ctx: AuthCtx, userId: string, input: z.infer<typeof earningProfileSchema>) {
  const { legalEntityId, user } = await assertTeamUser(ctx, userId);
  const [before] = await ensureProfiles(legalEntityId, [userId]);
  const data: Prisma.EarningProfileUpdateInput = { updatedById: ctx.user.id };
  for (const k of ["baseKop", "normBonusKop", "tierBonusKop"] as const) if (input[k] !== undefined) data[k] = BigInt(input[k]!);
  if (input.normOverrideKop !== undefined) data.normOverrideKop = input.normOverrideKop == null ? null : BigInt(input.normOverrideKop);
  for (const k of ["payMode", "plannedShifts", "outletId", "normEnabled", "tierPctBp", "coachEnabled", "active"] as const) if (input[k] !== undefined) (data as Record<string, unknown>)[k] = input[k];
  const after = await db.earningProfile.update({ where: { id: before.id }, data });
  await audit(ctx, "earnings.profile", "earnings", userId, { summary: `Условия оплаты: ${user.name}`, before, after });
  return profileDto(after);
}

export async function patchGoal(ctx: AuthCtx, id: string, input: z.infer<typeof coachGoalPatchSchema>) {
  const legalEntityId = await managerEntity(ctx);
  const g = await db.coachGoal.findUnique({ where: { id } });
  if (!g || g.legalEntityId !== legalEntityId) throw notFound("Цель не найдена");
  if (g.status === "ACHIEVED" || g.status === "MISSED") throw conflict("Цель уже подведена — её нельзя изменить");
  const s = await earningSettings(legalEntityId);
  const params = { ...(g.params as unknown as GoalParams) };
  if (input.target !== undefined) params.target = input.target;
  const data: Prisma.CoachGoalUpdateInput = { editedById: ctx.user.id, source: g.source === "COACH" && (input.target !== undefined || input.rewardKop !== undefined || input.title) ? "COACH_EDITED" : g.source, params: params as never };
  if (input.status) data.status = input.status;
  if (input.rewardKop !== undefined) data.rewardKop = BigInt(boundReward(input.rewardKop, Number(s.minBonusKop), Number(s.maxBonusKop)));
  if (input.title) data.title = input.title;
  const after = await db.coachGoal.update({ where: { id }, data });
  await audit(ctx, "earnings.goal", "earnings", id, { summary: `${after.title}: ${g.status} → ${after.status}`, before: g, after });
  return goalDto(after);
}

export async function regenerateGoals(ctx: AuthCtx, userId: string) {
  const { legalEntityId } = await assertTeamUser(ctx, userId);
  const today = todayMsk();
  const d = await loadEntity(legalEntityId, [userId], monthOf(today));
  const prof = d.profiles.get(userId)!;
  const own = d.stats.filter((x) => x.userId === userId);
  const outletId = await cashierOutlet(userId, legalEntityId, prof, own);
  if (!outletId) throw badRequest("Не найдена точка сотрудника");
  const peers = d.stats.filter((x) => x.userId !== userId && x.outletId === outletId && x.date >= addDays(today, -180));
  const goals = await ensureTodayGoals(legalEntityId, userId, outletId, own, peers, d.s, prof, true);
  await audit(ctx, "earnings.goals.regenerate", "earnings", userId, { summary: "Цели коуча пересчитаны" });
  return uniqueLiveGoals(goals.filter((g) => g.status !== "DISABLED")).map((g) => goalDto(g));
}

export async function addAdjustment(ctx: AuthCtx, userId: string, input: z.infer<typeof adjustmentSchema>) {
  const { legalEntityId, user } = await assertTeamUser(ctx, userId);
  const date = input.date ?? todayMsk();
  const month = monthOf(date);
  const sheet = await db.payrollSheet.findUnique({ where: { legalEntityId_month: { legalEntityId, month } } });
  if (sheet?.status === "APPROVED") throw conflict("Расчётный лист за этот месяц уже утверждён");
  const e = await db.earningEntry.create({
    data: { key: `manual:${randomUUID()}`, legalEntityId, userId, month, date: parseDateOnly(date), kind: input.kind, amountKop: BigInt(input.amountKop), title: input.title, createdById: ctx.user.id, decidedById: ctx.user.id, decidedAt: new Date() },
  });
  await audit(ctx, "earnings.adjustment", "earnings", e.id, { summary: `${user.name}: ${input.kind === "PENALTY" ? "штраф" : "корректировка"} ${formatRub(input.amountKop)} — ${input.title}` });
  return serialize(e);
}

export async function deleteAdjustment(ctx: AuthCtx, id: string) {
  const legalEntityId = await managerEntity(ctx);
  const e = await db.earningEntry.findUnique({ where: { id } });
  if (!e || e.legalEntityId !== legalEntityId || (e.kind !== "PENALTY" && e.kind !== "ADJUST")) throw notFound("Запись не найдена");
  const sheet = await db.payrollSheet.findUnique({ where: { legalEntityId_month: { legalEntityId, month: e.month } } });
  if (sheet?.status === "APPROVED") throw conflict("Расчётный лист за этот месяц уже утверждён");
  await db.earningEntry.delete({ where: { id } });
  await audit(ctx, "earnings.adjustment.deleted", "earnings", id, { summary: e.title, before: e });
  return { ok: true };
}

/** Задача выполнена → руководитель подтверждает награду, она попадает в «Мой заработок» (в границах и бюджете). */
export async function decideTaskReward(ctx: AuthCtx, taskId: string, approve: boolean, comment?: string) {
  const { legalEntityId, outletId } = await managerScope(ctx);
  const t = await db.workTask.findUnique({ where: { id: taskId } });
  if (!t || !t.assigneeId) throw notFound("Задача не найдена");
  if (outletId) {
    await assertOutlet(ctx, t.outletId, legalEntityId);
    const employee = await db.employee.findUnique({ where: { userId: t.assigneeId }, select: { legalEntityId: true, outletId: true, status: true } });
    if (employee?.outletId !== outletId || employee.legalEntityId !== legalEntityId || employee.status !== "ACTIVE") throw forbidden("Задача не относится к команде вашей точки");
  }
  if (t.rewardStatus !== "PENDING") throw conflict("Награда по задаче уже рассмотрена или не ожидает подтверждения");
  if (t.status !== "DONE") throw conflict("Задача ещё не выполнена");
  if (t.assigneeId === ctx.user.id) throw forbidden("Свою награду подтверждает другой руководитель");
  const s = await earningSettings(legalEntityId);
  const date = todayMsk();
  const month = monthOf(date);
  let amount = 0, capped = false;
  if (approve) {
    const base = t.rewardKop != null ? Number(t.rewardKop) : t.metricKey ? metricReward(s, t.metricKey).rewardKop : 0;
    const budget = await Budget.load(s, [month]);
    const prof = (await ensureProfiles(legalEntityId, [t.assigneeId]))[0];
    const c = budget.take(month, outletId ?? prof?.outletId ?? t.outletId, Math.min(base, Number(s.maxBonusKop) * 5));
    amount = c.amount; capped = c.capped;
  }
  await db.$transaction(async (tx) => {
    const changed = await tx.workTask.updateMany({
      where: { id: taskId, updatedAt: t.updatedAt, rewardStatus: "PENDING" },
      data: { rewardStatus: approve ? "CONFIRMED" : "REJECTED", rewardDecidedById: ctx.user.id, rewardDecidedAt: new Date() },
    });
    if (!changed.count) throw conflict("Задача уже изменена, обновите страницу");
    if (approve && amount > 0) {
      await tx.earningEntry.create({
        data: { key: `task:${t.id}`, legalEntityId, outletId: t.outletId, userId: t.assigneeId!, month, date: parseDateOnly(date), kind: t.metricKey ? "METRIC" : "TASK", amountKop: BigInt(amount), title: `Задача: ${t.title}`, sourceType: t.metricKey ?? "work-task", sourceId: t.id, note: [capped ? "Урезано: исчерпан месячный бюджет бонусов" : null, comment || null].filter(Boolean).join(". ") || null, createdById: ctx.user.id, decidedById: ctx.user.id, decidedAt: new Date() },
      });
    }
  });
  await audit(ctx, approve ? "earnings.task.approve" : "earnings.task.reject", "work-tasks", taskId, { summary: `${t.title}: ${approve ? `+${formatRub(amount)}${capped ? " (урезано лимитом)" : ""}` : "награда отклонена"}` });
  return { ok: true, amountKop: amount, capped };
}

// ───────────── Расчётный лист ─────────────

export async function payrollSheet(ctx: AuthCtx, month: string) {
  const legalEntityId = await managerEntity(ctx);
  if (!can(ctx, "staff.pay") && !can(ctx, "finance.edit")) throw forbidden("Недостаточно прав для расчётного листа");
  if (!/^\d{4}-\d{2}$/.test(month) || month > monthOf(todayMsk())) throw badRequest("Неверный месяц");
  const existing = await db.payrollSheet.findUnique({ where: { legalEntityId_month: { legalEntityId, month } } });
  if (existing?.status === "APPROVED") return serialize({ ...existing, preview: false });
  const users = await teamUsers(legalEntityId);
  const d = await loadEntity(legalEntityId, users.map((u) => u.id), month);
  const lines = users.filter((u) => d.profiles.get(u.id)?.active).map((u) => {
    const sm = summarize(d, u.id, month, null);
    const base = sm.forecast.baseKop;
    const total = base + sm.bonusesKop;
    // Чаевые и оплата доставок только показываются в «Заработано»: в лист и проводку ФОТ они не попадают (решение продукта).
    const { deliveryKop: _delivery, tipsKop: _tips, ...payable } = sm.breakdown;
    void _delivery; void _tips;
    return { userId: u.id, name: u.name, role: u.role, payMode: sm.profile.payMode, shifts: sm.shiftsWorked, baseKop: base, ...payable, totalKop: Math.max(0, total) };
  });
  return { legalEntityId, month, status: "DRAFT", lines, totalKop: lines.reduce((a, l) => a + l.totalKop, 0), preview: true, partial: month === monthOf(todayMsk()) };
}

async function payrollCategory() {
  return db.financeCategory.upsert({ where: { name_kind: { name: "Заработная плата", kind: "EXPENSE" } }, update: {}, create: { name: "Заработная плата", kind: "EXPENSE", group: "PAYROLL", isSystem: true } });
}

/** Расчётный лист утверждают только собственник и гендиректор: право согласовывать расходы (у финменеджера) на ФОТ не распространяется. */
export function assertPayrollApprover(ctx: AuthCtx) {
  if (ctx.user.role !== "OWNER" && ctx.user.role !== "CEO") throw forbidden("Расчётный лист утверждает собственник или гендиректор");
}

/** Утверждение: снимок листа и начисление ФОТ в финансах (плановый расход на конец месяца, выплату проводит бухгалтерия). */
export async function approvePayroll(ctx: AuthCtx, month: string) {
  assertPerm(ctx, "earnings.manage");
  assertPerm(ctx, "finance.approve");
  assertPayrollApprover(ctx);
  assertFreshFactor(ctx);
  const sheet = await payrollSheet(ctx, month);
  if (!("preview" in sheet) || !sheet.preview) throw conflict("Расчётный лист уже утверждён");
  const legalEntityId = sheet.legalEntityId as string;
  const totalKop = Number(sheet.totalKop);
  if (totalKop <= 0) throw badRequest("Начислять нечего: итог листа 0 ₽");
  const account = (await db.account.findFirst({ where: { legalEntityId, isArchived: false, type: "BANK" }, orderBy: { createdAt: "asc" } })) ?? (await db.account.findFirst({ where: { legalEntityId, isArchived: false }, orderBy: { createdAt: "asc" } }));
  if (!account) throw badRequest("Нет счёта в финансах для начисления зарплаты");
  const cat = await payrollCategory();
  const date = parseDateOnly(endOfMonth(`${month}-01`));
  const result = await db.$transaction(async (tx) => {
    const current = await tx.payrollSheet.findUnique({ where: { legalEntityId_month: { legalEntityId, month } } });
    if (current?.status === "APPROVED") throw conflict("Расчётный лист уже утверждён");
    const t = await tx.transaction.create({
      data: { legalEntityId, accountId: account.id, categoryId: cat.id, kind: "EXPENSE", status: "PLANNED", amountKop: BigInt(totalKop), date, description: `Начисление зарплаты за ${month} (расчётный лист «Мой заработок»)`, source: "PAYROLL", sourceId: `${legalEntityId}:${month}`, approvedById: ctx.user.id, approvedAt: new Date(), createdById: ctx.user.id },
    });
    const s = await tx.payrollSheet.upsert({
      where: { legalEntityId_month: { legalEntityId, month } },
      create: { legalEntityId, month, status: "APPROVED", lines: sheet.lines as never, totalKop: BigInt(totalKop), approvedById: ctx.user.id, approvedAt: new Date(), transactionId: t.id },
      update: { status: "APPROVED", lines: sheet.lines as never, totalKop: BigInt(totalKop), approvedById: ctx.user.id, approvedAt: new Date(), transactionId: t.id },
    });
    return { sheet: s, transactionId: t.id };
  }, { isolationLevel: "Serializable" });
  await audit(ctx, "earnings.payroll.approve", "earnings", result.sheet.id, { summary: `Расчётный лист ${month}: ${formatRub(totalKop)}, начисление в финансах` });
  return serialize({ ...result.sheet, preview: false });
}

/** Вернуть лист в черновик: плановое начисление в финансах отменяется. */
export async function reopenPayroll(ctx: AuthCtx, month: string) {
  assertPerm(ctx, "earnings.manage", "finance.approve");
  assertPayrollApprover(ctx);
  assertFreshFactor(ctx);
  const legalEntityId = await managerEntity(ctx);
  const sheet = await db.payrollSheet.findUnique({ where: { legalEntityId_month: { legalEntityId, month } } });
  if (!sheet || sheet.status !== "APPROVED") throw notFound("Утверждённый лист не найден");
  if (sheet.transactionId) {
    const t = await db.transaction.findUnique({ where: { id: sheet.transactionId } });
    if (t && t.status === "COMPLETED") throw conflict("Зарплата уже выплачена (операция проведена) — сначала отмените её в финансах");
    if (t) await db.transaction.update({ where: { id: t.id }, data: { status: "CANCELLED" } });
  }
  await db.payrollSheet.update({ where: { id: sheet.id }, data: { status: "DRAFT", transactionId: null, approvedAt: null, approvedById: null } });
  await audit(ctx, "earnings.payroll.reopen", "earnings", sheet.id, { summary: `Расчётный лист ${month} возвращён в черновик` });
  return { ok: true };
}

/** Задача отмечена выполненной: если у неё есть награда — ждёт подтверждения руководителя. */
export function rewardStatusOnStatus(t: { rewardKop: bigint | number | null; metricKey: string | null; rewardStatus: string | null }, status: string) {
  const hasReward = (t.rewardKop != null && Number(t.rewardKop) > 0) || !!t.metricKey;
  if (!hasReward) return t.rewardStatus;
  if (t.rewardStatus === "CONFIRMED" || t.rewardStatus === "REJECTED") return t.rewardStatus;
  return status === "DONE" ? "PENDING" : null;
}
