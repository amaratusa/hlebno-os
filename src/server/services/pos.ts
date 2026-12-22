import { notifyOwnerRefund, notifyOwnerZReport } from "@/server/ops/owner-alerts";
import { PUBLIC_PRODUCT_COVER } from "@/lib/catalog/product-cover";
import { assignedOutlet, assertOutlet } from "../auth/outlet-scope";
import { assertUserDelegation } from "../auth/delegation";
import { createHmac, timingSafeEqual } from "node:crypto";
import { db } from "../db";
import { audit } from "../audit";
import { assertPerm, canManageTerminal, type AuthCtx } from "../auth/context";
import { ALL_ENTITIES_ROLES, resolvePermissions } from "../auth/permissions";
import { hashPassword, verifyPassword } from "../auth/password";
import { AppError, badRequest, conflict, forbidden, notFound } from "../errors";
import { hit, LIMITS } from "../rate-limit";
import { isDemo } from "../demo";
import { posNav } from "@/lib/pos/terminal";
import { serialize } from "./common";
import { postClosedShiftFinance } from "./pos-finance";
import { logSync, setState } from "../integrations/http";
import { todayMsk, parseDateOnly } from "@/lib/dates";
import type { RoleCode } from "@/lib/labels";
import { discountBp, normalizeContact, paymentMethodOf, priceCart, refundChannels, shiftExpired, shiftTotals, splitPayment } from "@/lib/pos/calc";
import {
  AtolWebServerAdapter, EmulatorAdapter, FiscalError, newId, parseAtolSettings,
  type PayMethod, type AtolSettings, type FiscalAdapter, type FiscalResult, type FiscalTask,
} from "@/lib/pos/fiscal";
import type { z } from "zod";
import type { atolSettingsSchema, posCancelSchema, posRefundSchema, posSaleSchema, fiscalAckSchema } from "@/lib/schemas-pos";
import type { Prisma, PosPayKind } from "@/generated/prisma/client";
import { DELIVERY_LINE_NAME } from "@/lib/pos/preorder";
import { recomputeOrderPay } from "./order-pay";
import { earningSettings, recapAfterClose, syncOutletCoach, type ShiftRecap } from "./earnings";
import { outletExpiry } from "./coach-expiry";
import { createFefoMovements } from "./stock-batches";
import { computeBalances } from "./ops/stock";
import { loadOptionsById, loadProductModifiers, groupsForPos } from "./modifiers";
import { effectsOf, lineNameWith, selectedOptions, unitPriceWith, validateSelection, type ModOption } from "@/lib/pos/modifiers";
import { linkPayLegs, linkRefundTxs, preparePayLegs, refundThroughProviders } from "./payment-legs";
import { paymentsForPos } from "./payment-core";
import { modesOf, planLines, planRefund, postConsumption, postRefundConsumption, shiftConsumption, type LinePlan } from "./sale-consumption";

export const POS_CASHIER_COOKIE = "hos_pos_cashier";
const CASHIER_TTL_MS = 12 * 3600 * 1000;
const SETTINGS_KEY = "atol";

// ───────────────────────── Настройки ККТ ─────────────────────────

export async function atolSettings(): Promise<AtolSettings> {
  const st = await db.integrationState.findUnique({ where: { key: SETTINGS_KEY } });
  const s = parseAtolSettings(st?.settings);
  // Публичный демо-стенд всегда работает на эмуляторе.
  if (isDemo()) s.mode = "emulator";
  return s;
}

export async function getAtolSettings(ctx: AuthCtx) {
  assertPerm(ctx, "integrations.manage");
  return { ...(await atolSettings()), demo: isDemo() };
}

export async function updateAtolSettings(ctx: AuthCtx, input: z.infer<typeof atolSettingsSchema>) {
  assertPerm(ctx, "integrations.manage");
  if (isDemo() && input.mode !== "emulator") throw forbidden("В демо-версии касса работает только на эмуляторе");
  const before = await atolSettings();
  await setState(SETTINGS_KEY, { settings: input, enabled: input.mode !== "emulator" });
  await audit(ctx, "pos.settings", "integration", SETTINGS_KEY, { summary: `Касса: режим ${input.mode}`, before, after: input });
  return input;
}

/** Счётчик номеров ФД эмулятора — атомарно в БД, чтобы номера не повторялись между запросами. */
async function nextEmulatorDoc(): Promise<number> {
  const rows = await db.$queryRaw<{ value: unknown }[]>`
    INSERT INTO "AppSetting" ("key", "value", "updatedAt") VALUES ('pos.emulator.fd', '1'::jsonb, now())
    ON CONFLICT ("key") DO UPDATE SET "value" = to_jsonb((("AppSetting"."value" #>> '{}')::int) + 1), "updatedAt" = now()
    RETURNING "value"`;
  return Number(rows[0]?.value ?? 1);
}

function serverAdapter(s: AtolSettings, shiftNumber: number | null): FiscalAdapter | null {
  if (s.mode === "emulator") return new EmulatorAdapter({ nextDocNumber: nextEmulatorDoc, shiftNumber: () => shiftNumber });
  if (s.mode === "server") return new AtolWebServerAdapter(s, fetch, "server");
  return null; // browser: задание выполняет касса
}

type FiscalOutcome = { status: "DONE"; result: FiscalResult } | { status: "FAILED"; error: string } | { status: "PENDING"; task: FiscalTask };

async function runFiscal(s: AtolSettings, task: FiscalTask, shiftNumber: number | null): Promise<FiscalOutcome> {
  const adapter = serverAdapter(s, shiftNumber);
  if (!adapter) return { status: "PENDING", task };
  try {
    const result = await adapter.execute(task);
    await logSync("atol", task.kind, "OK", `${task.kind}: ФД ${result.docNumber ?? "—"}${result.emulated ? " (эмулятор)" : ""}`);
    return { status: "DONE", result };
  } catch (e) {
    const msg = e instanceof FiscalError || e instanceof Error ? e.message : String(e);
    await logSync("atol", task.kind, "ERROR", msg);
    return { status: "FAILED", error: msg.slice(0, 500) };
  }
}

// ───────────────────────── Кассиры и PIN ─────────────────────────

export interface PosActor {
  /** Сессия, под которой открыт терминал. */
  session: AuthCtx;
  /** Кассир, выполняющий действие (вошёл по PIN или владелец сессии). */
  cashier: AuthCtx;
  /** true, если кассир подтверждён cookie после входа по PIN (не просто владелец сессии). */
  cashierAuthenticated: boolean;
}

async function ctxForUser(userId: string, base: AuthCtx): Promise<AuthCtx | null> {
  const u = await db.user.findUnique({ where: { id: userId }, include: { permissions: true, memberships: true } });
  if (!u || !u.isActive) return null;
  const role = u.role as RoleCode;
  const legalEntityIds = ALL_ENTITIES_ROLES.includes(role) ? (await db.legalEntity.findMany({ select: { id: true } })).map((e) => e.id) : u.memberships.map((m) => m.legalEntityId);
  return {
    sessionId: base.sessionId, ip: base.ip, twoFactorPending: false, legalEntityIds,
    user: { id: u.id, email: u.email, name: u.name, role, totpEnabled: u.totpEnabled, mustChangePassword: u.mustChangePassword },
    permissions: resolvePermissions(role, u.permissions),
  };
}

function sign(sessionId: string, userId: string, exp: number) {
  const secret = process.env.SESSION_SECRET ?? "";
  return createHmac("sha256", secret).update(`pos:${sessionId}:${userId}:${exp}`).digest("base64url");
}

export function cashierCookieValue(sessionId: string, userId: string, now = Date.now()) {
  const exp = now + CASHIER_TTL_MS;
  return `${userId}.${exp}.${sign(sessionId, userId, exp)}`;
}

/** Определить кассира по подписанной cookie (привязана к сессии терминала). */
export async function resolveActor(session: AuthCtx, cookie: string | null): Promise<PosActor> {
  assertPerm(session, "pos.use");
  // Кассовый компьютер: сотрудник вошёл с экрана «Добро пожаловать» (PIN или пароль руководителя) — он и есть кассир.
  if (session.terminal) return { session, cashier: session, cashierAuthenticated: true };
  if (cookie) {
    const [userId, expS, sig] = cookie.split(".");
    const exp = Number(expS);
    if (userId && sig && exp > Date.now()) {
      const good = Buffer.from(sign(session.sessionId, userId, exp));
      const got = Buffer.from(sig);
      if (good.length === got.length && timingSafeEqual(good, got)) {
        if (userId === session.user.id) return { session, cashier: session, cashierAuthenticated: true };
        const c = await ctxForUser(userId, session);
        if (c?.permissions.has("pos.use")) {
          const point = await assignedOutlet(session);
          if (!point) return { session, cashier: c, cashierAuthenticated: true };
          const eligible = await db.employee.findFirst({
            where: { userId, status: "ACTIVE", legalEntityId: point.legalEntityId, outletId: point.id, user: { posPinHash: { not: null } } },
            select: { id: true },
          });
          if (eligible && c.legalEntityIds.includes(point.legalEntityId)) {
            return { session, cashier: { ...c, legalEntityIds: [point.legalEntityId], posSessionOutletId: point.id }, cashierAuthenticated: true };
          }
        }
      }
    }
  }
  return { session, cashier: session, cashierAuthenticated: false };
}

/** Сколько неверных PIN подряд допускается, прежде чем PIN сотрудника блокируется. */
export const PIN_MAX_FAILED = 5;
export const PIN_LOCK_MS = 5 * 60_000;

/**
 * Проверка PIN. Два уровня защиты от подбора: окно в памяти процесса и счётчик в БД
 * (действует на всех экземплярах сервера): после 5 ошибок подряд PIN блокируется на 5 минут.
 */
export async function checkPin(userId: string, pin: string, now = Date.now()) {
  const wait = hit(`pin:${userId}`, LIMITS.pin, now);
  if (wait !== null) throw new AppError(429, `Слишком много попыток PIN. Повторите через ${Math.ceil(wait / 60)} мин`, "rate_limited");
  const u = await db.user.findUnique({ where: { id: userId }, select: { id: true, isActive: true, posPinHash: true, posPinFailed: true, posPinLockedUntil: true } });
  if (u?.posPinLockedUntil && u.posPinLockedUntil.getTime() > now) {
    throw new AppError(429, `PIN заблокирован после ${PIN_MAX_FAILED} ошибок. Повторите через ${Math.ceil((u.posPinLockedUntil.getTime() - now) / 60_000)} мин или войдите как руководитель`, "rate_limited");
  }
  if (!u || !u.isActive || !u.posPinHash || !(await verifyPassword(pin, u.posPinHash))) {
    if (u) {
      const failed = u.posPinFailed + 1;
      const lock = failed >= PIN_MAX_FAILED;
      await db.user.update({ where: { id: u.id }, data: { posPinFailed: lock ? 0 : failed, posPinLockedUntil: lock ? new Date(now + PIN_LOCK_MS) : null } });
    }
    throw badRequest("Неверный PIN");
  }
  if (u.posPinFailed || u.posPinLockedUntil) await db.user.update({ where: { id: u.id }, data: { posPinFailed: 0, posPinLockedUntil: null } });
  return u;
}

/** Кто может стоять за кассой этой точки (без учёта PIN): активный, с доступом к юрлицу, на точке руководителя — её сотрудник. */
async function cashierWhere(ctx: AuthCtx, outletId: string) {
  const o = await outletOf(ctx, outletId);
  const point = await assignedOutlet(ctx);
  return { isActive: true, ...(point ? { employee: { is: { status: "ACTIVE" as const, legalEntityId: point.legalEntityId, outletId: point.id } } } : {}), OR: [{ role: { in: ALL_ENTITIES_ROLES } }, { memberships: { some: { legalEntityId: o.legalEntityId } } }] };
}

/** Сотрудники, которые могут войти на кассу по PIN в этом юрлице. */
export async function listCashiers(ctx: AuthCtx, outletId: string) {
  assertPerm(ctx, "pos.use");
  const users = await db.user.findMany({
    where: { ...(await cashierWhere(ctx, outletId)), posPinHash: { not: null } },
    include: { permissions: true },
    orderBy: { name: "asc" },
  });
  return users
    .map((u) => ({ u, perms: resolvePermissions(u.role as RoleCode, u.permissions) }))
    .filter((x) => x.perms.has("pos.use"))
    .map(({ u, perms }) => ({ id: u.id, name: u.name, role: u.role, canApprove: perms.has("pos.approve") }));
}

export async function cashierLogin(session: AuthCtx, outletId: string, userId: string, pin: string) {
  assertPerm(session, "pos.use");
  const list = await listCashiers(session, outletId);
  const c = list.find((x) => x.id === userId);
  if (!c) throw badRequest("Сотрудник не может работать на этой кассе");
  await checkPin(userId, pin);
  await audit(session, "pos.cashier.login", "user", userId, { summary: `Вход на кассу: ${c.name}` });
  return { cashier: c, cookie: cashierCookieValue(session.sessionId, userId) };
}

export async function setPin(ctx: AuthCtx, pin: string, userId?: string | null) {
  const target = userId && userId !== ctx.user.id ? userId : ctx.user.id;
  if (target !== ctx.user.id) assertPerm(ctx, "users.manage");
  // Свой PIN задаёт и продавец из обычного кабинета (касса у него — только на кассовом компьютере точки).
  else if (!ctx.posOnTerminal) assertPerm(ctx, "pos.use");
  if (/^(\d)\1+$/.test(pin) || "0123456789".includes(pin) || "9876543210".includes(pin)) throw badRequest("Слишком простой PIN: не используйте одинаковые цифры и цифры подряд");
  const u = await db.user.findUnique({ where: { id: target }, include: { permissions: true, memberships: true } });
  if (!u) throw notFound("Сотрудник не найден");
  if (target !== ctx.user.id) assertUserDelegation(ctx, u);
  await db.user.update({ where: { id: target }, data: { posPinHash: await hashPassword(pin) } });
  await audit(ctx, "pos.pin.set", "user", target, { summary: `PIN кассы: ${u.name}` });
  return { ok: true };
}

/** Подтверждение управляющего: сам кассир с правом pos.approve или PIN сотрудника с этим правом. */
export async function approver(actor: PosActor, legalEntityId: string, outletId: string, approval: { userId: string; pin: string } | null | undefined, what: string): Promise<string> {
  await assertOutlet(actor.cashier, outletId, legalEntityId);
  if (actor.cashier.permissions.has("pos.approve")) return actor.cashier.user.id;
  if (!approval) throw new AppError(403, `Нужно подтверждение управляющего: ${what}`, "approval_required");
  await checkPin(approval.userId, approval.pin);
  const c = await ctxForUser(approval.userId, actor.session);
  if (!c || !c.permissions.has("pos.approve") || !c.legalEntityIds.includes(legalEntityId)) throw forbidden("У этого сотрудника нет права подтверждать операции на кассе");
  await assertOutlet(c, outletId, legalEntityId);
  return c.user.id;
}

// ───────────────────────── Каталог ─────────────────────────

export async function outletOf(ctx: AuthCtx, id: string) {
  const o = await db.outlet.findUnique({ where: { id } });
  if (!o) throw notFound("Точка не найдена");
  await assertOutlet(ctx, o.id, o.legalEntityId);
  return o;
}

export async function posCatalog(ctx: AuthCtx, outletId: string) {
  assertPerm(ctx, "pos.use");
  const o = await outletOf(ctx, outletId);
  const [products, images, stock] = await Promise.all([
    db.product.findMany({
      where: { isActive: true, priceKop: { not: null }, OR: [{ outletIds: { isEmpty: true } }, { outletIds: { has: outletId } }] },
      include: { category: true },
      orderBy: [{ posSort: "asc" }, { name: "asc" }],
    }),
    db.attachment.findMany({ where: { entityType: PUBLIC_PRODUCT_COVER, mimeType: { startsWith: "image/" } }, orderBy: { createdAt: "desc" }, select: { id: true, entityId: true } }),
    outletPosStock(o.legalEntityId, outletId),
  ]);
  const img = new Map<string, string>();
  for (const a of images) if (!img.has(a.entityId)) img.set(a.entityId, a.id);
  const mods = await loadProductModifiers(db, products.map((p) => p.id));
  // Подсказка «срок» на плитке: товары точки, которые не успеют разойтись до срока годности (по правилам коуча).
  const expiry = new Map<string, { until: string; daysLeft: number; units: number }>();
  try {
    const ex = await outletExpiry(await earningSettings(o.legalEntityId), outletId, todayMsk());
    for (const it of ex.plan) if (it.productId) expiry.set(it.productId, { until: it.until, daysLeft: it.daysAvail - 1, units: Math.ceil(it.riskUnits - 1e-9) });
  } catch { /* подсказка о сроках не должна мешать продаже */ }
  const groups = new Map<string, { id: string; name: string; sortOrder: number }>();
  for (const p of products) if (p.category) groups.set(p.category.id, { id: p.category.id, name: p.category.name, sortOrder: p.category.sortOrder });
  const stockByProduct = new Map(stock.items.map((s) => [s.productId, s]));
  return {
    groups: [...groups.values()].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "ru")),
    products: products.map((p) => {
      const s = stockByProduct.get(p.id);
      return {
        id: p.id, name: p.name, sku: p.sku, pluCode: p.pluCode, barcode: p.barcode, groupId: p.categoryId, priceKop: Number(p.priceKop), unit: p.unit,
        isWeighted: p.isWeighted || p.unit === "кг", color: p.posColor, imageId: img.get(p.id) ?? null,
        modifierGroups: groupsForPos(mods, p.id), expiry: expiry.get(p.id) ?? null,
        stock: s ? { onHandMilli: s.onHandMilli, unit: s.unit, minQtyMilli: s.minQtyMilli } : null,
      };
    }),
    loadedAt: new Date().toISOString(),
  };
}

/** Остатки готовых изделий на складе точки (витрина). Один агрегирующий запрос по складу, без N+1. */
export async function outletPosStock(legalEntityId: string, outletId: string) {
  const wh = await db.warehouse.findFirst({
    where: { outletId, isArchived: false, legalEntityId },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  if (!wh) return { warehouseId: null as string | null, items: [] as { productId: string; onHandMilli: number; unit: string; minQtyMilli: number | null; isWeighted: boolean }[] };
  const items = await db.stockItem.findMany({
    where: {
      isArchived: false,
      productId: { not: null },
      product: {
        isActive: true,
        writeOffMode: "FINISHED_STOCK",
        priceKop: { not: null },
        OR: [{ outletIds: { isEmpty: true } }, { outletIds: { has: outletId } }],
      },
    },
    select: { id: true, unit: true, minQtyMilli: true, productId: true, product: { select: { isWeighted: true, unit: true } } },
  });
  const bal = items.length ? await computeBalances([legalEntityId], wh.id) : [];
  const qty = new Map(bal.map((b) => [b.itemId, b.qtyMilli]));
  return {
    warehouseId: wh.id as string | null,
    items: items.flatMap((i) => {
      if (!i.productId || !i.product) return [];
      const isWeighted = i.product.isWeighted || i.product.unit === "кг" || i.unit === "кг";
      return [{
        productId: i.productId,
        onHandMilli: qty.get(i.id) ?? 0,
        unit: isWeighted ? "кг" : (i.product.unit || i.unit || "шт"),
        minQtyMilli: i.minQtyMilli,
        isWeighted,
      }];
    }),
  };
}

export async function posStock(ctx: AuthCtx, outletId: string) {
  assertPerm(ctx, "pos.use");
  const o = await outletOf(ctx, outletId);
  const stock = await outletPosStock(o.legalEntityId, outletId);
  return { outletId, warehouseId: stock.warehouseId, products: stock.items, loadedAt: new Date().toISOString() };
}

// ───────────────────────── Смены ─────────────────────────

type ShiftWithAll = Prisma.PosShiftGetPayload<{ include: { receipts: true; cashOps: true; openedBy: { select: { name: true } }; closedBy: { select: { name: true } } } }>;

function totalsOf(s: ShiftWithAll) {
  return shiftTotals(
    Number(s.openingCashKop),
    s.receipts.map((r) => ({ type: r.type, status: r.status, totalKop: Number(r.totalKop), cashKop: Number(r.cashKop), cardKop: Number(r.cardKop), sbpKop: Number(r.sbpKop), discountKop: Number(r.discountKop), payKind: r.payKind, prepaidOffsetKop: Number(r.prepaidOffsetKop) })),
    s.cashOps.filter((o) => o.fiscalStatus !== "FAILED").map((o) => ({ type: o.type, amountKop: Number(o.amountKop) })),
  );
}

function shiftDto(s: ShiftWithAll) {
  const rest: Partial<ShiftWithAll> = { ...s };
  delete rest.receipts;
  delete rest.cashOps;
  const cashOps = s.cashOps;
  return { ...serialize(rest), cashOps: serialize(cashOps), totals: totalsOf(s), expired: s.status === "OPEN" && shiftExpired(s.openedAt) };
}

const SHIFT_INCLUDE = { receipts: true, cashOps: { orderBy: { createdAt: "asc" } }, openedBy: { select: { name: true } }, closedBy: { select: { name: true } } } as const;

async function shiftOf(ctx: AuthCtx, id: string) {
  const s = await db.posShift.findUnique({ where: { id }, include: SHIFT_INCLUDE });
  if (!s) throw notFound("Смена не найдена");
  await assertOutlet(ctx, s.outletId, s.legalEntityId);
  return s;
}

export async function currentShift(ctx: AuthCtx, outletId: string) {
  assertPerm(ctx, "pos.use");
  await outletOf(ctx, outletId);
  const s = await db.posShift.findFirst({ where: { outletId, status: "OPEN" }, include: SHIFT_INCLUDE });
  return s ? { ...shiftDto(s), consumption: await shiftConsumption(s.id) } : null;
}

export async function shiftReport(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "pos.use");
  const s = await shiftOf(ctx, id);
  return { ...shiftDto(s), consumption: await shiftConsumption(s.id) };
}

export async function listShifts(ctx: AuthCtx, outletId: string) {
  assertPerm(ctx, "pos.use");
  await outletOf(ctx, outletId);
  const rows = await db.posShift.findMany({ where: { outletId }, include: SHIFT_INCLUDE, orderBy: { number: "desc" }, take: 30 });
  return rows.map(shiftDto);
}

export const operatorOf = (a: PosActor) => ({ name: a.cashier.user.name });

export async function openShift(actor: PosActor, outletId: string, openingCashKop: number) {
  const o = await outletOf(actor.cashier, outletId);
  if (await db.posShift.findFirst({ where: { outletId, status: "OPEN" } })) throw conflict("Смена на этой точке уже открыта");
  const s = await atolSettings();
  const last = await db.posShift.findFirst({ where: { outletId }, orderBy: { number: "desc" }, select: { number: true } });
  const number = (last?.number ?? 0) + 1;
  const task: FiscalTask = { id: newId(), kind: "openShift", operator: operatorOf(actor) };
  const f = await runFiscal(s, task, number);
  if (f.status === "FAILED") throw badRequest(`ККТ не открыла смену: ${f.error}`);
  const shift = await db.posShift.create({
    data: {
      legalEntityId: o.legalEntityId, outletId, number, openedById: actor.cashier.user.id, openingCashKop: BigInt(openingCashKop),
      openFiscalStatus: f.status === "DONE" ? "DONE" : "PENDING", fiscalShiftNumber: f.status === "DONE" ? f.result.shiftNumber ?? number : null,
    },
    include: SHIFT_INCLUDE,
  }).catch((e) => {
    if ((e as { code?: string }).code === "P2002") throw conflict("Смена на этой точке уже открыта");
    throw e;
  });
  await audit(actor.cashier, "pos.shift.opened", "posShift", shift.id, { summary: `${o.name}: смена №${number}, в кассе ${openingCashKop / 100} ₽` });
  // Цели коуча по срокам годности выдаются при открытии смены тем, кто на смене. Сбой не должен мешать открытию.
  try { await syncOutletCoach(o.legalEntityId, outletId, actor.cashier.user.id, true); } catch (e) { console.error("[coach] цели при открытии смены не выданы", e instanceof Error ? e.message : e); }
  return { shift: shiftDto(shift), task: f.status === "PENDING" ? f.task : null };
}

export async function reportX(actor: PosActor, shiftId: string) {
  const sh = await shiftOf(actor.cashier, shiftId);
  if (sh.status !== "OPEN") throw badRequest("Смена закрыта");
  const f = await runFiscal(await atolSettings(), { id: newId(), kind: "reportX", operator: operatorOf(actor) }, sh.number);
  await audit(actor.cashier, "pos.shift.x", "posShift", sh.id, { summary: `X-отчёт, смена №${sh.number}` });
  return { report: { ...shiftDto(sh), consumption: await shiftConsumption(sh.id) }, task: f.status === "PENDING" ? f.task : null, fiscalError: f.status === "FAILED" ? f.error : null };
}

export async function closeShift(actor: PosActor, shiftId: string, countedCashKop: number | null | undefined) {
  const sh = await shiftOf(actor.cashier, shiftId);
  if (sh.status !== "OPEN") throw conflict("Смена уже закрыта");
  const notDone = sh.receipts.filter((r) => r.status === "PENDING" || r.status === "FAILED").length;
  if (notDone) throw conflict(`В смене есть непробитые чеки: ${notDone}. Повторите пробитие или аннулируйте их, затем закройте смену`);
  const totals = totalsOf(sh);
  const s = await atolSettings();
  const f = await runFiscal(s, { id: newId(), kind: "closeShift", operator: operatorOf(actor) }, sh.number);
  if (f.status === "FAILED") throw badRequest(`ККТ не закрыла смену: ${f.error}. Смена в системе остаётся открытой`);
  const counted = countedCashKop ?? null;
  const consumption = await shiftConsumption(sh.id);
  const zReport = { ...totals, consumption: consumption.map((c) => ({ ...c })), countedCashKop: counted, diffKop: counted === null ? null : counted - totals.expectedCashKop, closedAt: new Date().toISOString(), fiscalMode: s.mode };
  const done = await db.posShift.update({
    where: { id: sh.id },
    data: {
      status: "CLOSED", closedAt: new Date(), closedById: actor.cashier.user.id, countedCashKop: counted === null ? null : BigInt(counted), zReport,
      closeFiscalStatus: f.status === "DONE" ? "DONE" : "PENDING",
    },
    include: SHIFT_INCLUDE,
  });
  await audit(actor.cashier, "pos.shift.closed", "posShift", sh.id, { summary: `Z-отчёт, смена №${sh.number}: выручка ${totals.netKop / 100} ₽`, after: zReport });
  let finance: Awaited<ReturnType<typeof postClosedShiftFinance>> | { ok: false; skipped: string[] };
  try {
    // Перенос идёт с правами системы, не кассира: у продавца нет finance.edit, но выручка всё равно должна попасть в учёт.
    finance = await postClosedShiftFinance(done.id, actor.cashier.user.id);
  } catch (err) {
    console.error("[pos.finance] не удалось перенести выручку закрытой смены", done.id, err);
    finance = { ok: false, skipped: ["не удалось перенести выручку в финансы — повторите перенос в настройках"] };
  }
  let recap: ShiftRecap | null = null;
  try {
    recap = await recapAfterClose(sh.legalEntityId, actor.cashier.user.id, done.id);
  } catch {
    console.error("[pos.recap] не удалось подвести итоги смены", done.id);
  }
  void notifyOwnerZReport({ legalEntityId: sh.legalEntityId, shiftNumber: sh.number, netKop: totals.netKop, salesCount: totals.salesCount, diffKop: zReport.diffKop, cashierName: actor.cashier.user.name });
  return { shift: { ...shiftDto(done), consumption }, task: f.status === "PENDING" ? f.task : null, finance, recap };
}

export async function cashOperation(actor: PosActor, shiftId: string, type: "CASH_IN" | "CASH_OUT", amountKop: number, reason?: string | null) {
  const sh = await shiftOf(actor.cashier, shiftId);
  if (sh.status !== "OPEN") throw badRequest("Смена закрыта");
  if (type === "CASH_OUT" && amountKop > totalsOf(sh).expectedCashKop) throw badRequest("В кассе нет столько наличных");
  const s = await atolSettings();
  const f = await runFiscal(s, { id: newId(), kind: type === "CASH_IN" ? "cashIn" : "cashOut", operator: operatorOf(actor), amountKop }, sh.number);
  if (f.status === "FAILED") throw badRequest(`ККТ не провела операцию: ${f.error}`);
  const op = await db.posCashOp.create({ data: { shiftId, type, amountKop: BigInt(amountKop), reason: reason ?? null, userId: actor.cashier.user.id, fiscalStatus: f.status === "DONE" ? "DONE" : "PENDING" } });
  await audit(actor.cashier, type === "CASH_IN" ? "pos.cash.in" : "pos.cash.out", "posShift", shiftId, { summary: `${type === "CASH_IN" ? "Внесение" : "Изъятие"} ${amountKop / 100} ₽${reason ? `: ${reason}` : ""}` });
  return { op: serialize(op), task: f.status === "PENDING" ? f.task : null };
}

export async function openShiftFor(outletId: string) {
  const sh = await db.posShift.findFirst({ where: { outletId, status: "OPEN" } });
  if (!sh) throw conflict("Смена не открыта — откройте смену, чтобы пробивать чеки");
  if (shiftExpired(sh.openedAt)) throw conflict("Смена длится больше 24 часов — по закону её нужно закрыть (Z-отчёт) и открыть новую");
  return sh;
}

// ───────────────────────── Чеки ─────────────────────────

type ReceiptFull = Prisma.PosReceiptGetPayload<{ include: { lines: { include: { modifiers: true } }; order: { select: { number: true } }; cashier: { select: { name: true } }; approvedBy: { select: { name: true } }; refunds: { select: { id: true; status: true; totalKop: true; cardKop: true; sbpKop: true; lines: true } }; payments: { select: typeof PAYMENT_SELECT } } }>;
/** Платежи терминала и СБП, привязанные к чеку: для слипа, сверки и возвратов. */
const PAYMENT_SELECT = { id: true, channel: true, kind: true, status: true, provider: true, emulated: true, manual: true, amountKop: true, rrn: true, authCode: true, maskedPan: true, cardBrand: true, slipText: true, message: true, parentId: true } as const;

export const RECEIPT_INCLUDE = { lines: { orderBy: { sort: "asc" }, include: { modifiers: { orderBy: { sort: "asc" } } } }, order: { select: { number: true } }, cashier: { select: { name: true } }, approvedBy: { select: { name: true } }, refunds: { select: { id: true, status: true, totalKop: true, cardKop: true, sbpKop: true, lines: true } }, payments: { select: PAYMENT_SELECT, orderBy: { createdAt: "asc" } } } as const;

function refundedQty(r: ReceiptFull) {
  const m = new Map<string, { qty: number; amount: number }>();
  for (const x of r.refunds) {
    if (x.status === "CANCELLED") continue;
    for (const l of x.lines) {
      if (!l.refundOfLineId) continue;
      const cur = m.get(l.refundOfLineId) ?? { qty: 0, amount: 0 };
      cur.qty += l.qtyMilli; cur.amount += Number(l.amountKop);
      m.set(l.refundOfLineId, cur);
    }
  }
  return m;
}

export function receiptDto(r: ReceiptFull) {
  const refunded = refundedQty(r);
  const { refunds, order, ...rest } = r;
  return {
    ...serialize(rest),
    orderNumber: order?.number ?? null,
    lines: r.lines.map((l) => ({ ...serialize(l), refundedQtyMilli: refunded.get(l.id)?.qty ?? 0 })),
    refunds: refunds.map((x) => ({ id: x.id, status: x.status, totalKop: Number(x.totalKop) })),
  };
}

function taskForReceipt(r: { type: "SALE" | "REFUND"; payKind?: PosPayKind; prepayMethod?: string | null; prepaidOffsetKop?: bigint; totalKop: bigint; cashKop: bigint; cardKop: bigint; tenderedKop: bigint; customerContact: string | null; electronicOnly: boolean; lines: { name: string; productId?: string | null; priceKop: bigint; qtyMilli: number; amountKop: bigint; isWeighted: boolean }[] }, taskId: string, operator: { name: string }): FiscalTask {
  // Предоплата и её возврат: способ расчёта из чека (1214 «предоплата 100%» / «предоплата» / «аванс»), доставка — услуга (1212).
  const prepay = r.payKind === "PREPAYMENT" || r.payKind === "PREPAY_REFUND";
  const method: PayMethod = prepay ? ((r.prepayMethod as PayMethod | null) ?? "prepayment") : "fullPayment";
  return {
    id: taskId, kind: r.type === "SALE" ? "sell" : "sellReturn", operator,
    receipt: {
      lines: r.lines.map((l) => {
        const service = l.name === DELIVERY_LINE_NAME && !l.productId;
        return {
          name: l.name, priceKop: Number(l.priceKop), qtyMilli: l.qtyMilli, amountKop: Number(l.amountKop), isWeighted: l.isWeighted,
          ...(prepay || service ? { paymentMethod: method, paymentObject: service ? ("service" as const) : ("commodity" as const) } : {}),
        };
      }),
      totalKop: Number(r.totalKop), cashKop: Number(r.cashKop), cardKop: Number(r.cardKop), tenderedKop: Number(r.tenderedKop),
      customerContact: r.customerContact, electronicOnly: r.electronicOnly,
      ...(r.prepaidOffsetKop && Number(r.prepaidOffsetKop) > 0 ? { prepaidOffsetKop: Number(r.prepaidOffsetKop) } : {}),
    },
  };
}

function fiscalData(res: FiscalResult) {
  return {
    status: "FISCALIZED" as const, fiscalDocNumber: res.docNumber, fiscalSign: res.sign, fiscalReceiptNumber: res.receiptNumber, fiscalShiftNumber: res.shiftNumber,
    fnNumber: res.fnNumber, kktRegNumber: res.regNumber, fiscalAt: res.at && !Number.isNaN(Date.parse(res.at)) ? new Date(res.at) : new Date(), fnsUrl: res.fnsUrl, fiscalError: null,
  };
}

/** Себестоимость строки чека: по техкарте (сырьё из расхода), иначе учётная цена готового изделия или ручная оценка. */
export function lineCostKop(
  p: { stockItem: { costKop: bigint | null } | null; manualCostKop: bigint | null; writeOffMode?: "FINISHED_STOCK" | "TECH_CARD" },
  plan: LinePlan | undefined,
  qtyMilli: number,
): bigint | null {
  if (plan?.plan && plan.costKop !== null) return BigInt(plan.costKop);
  const unitCost = p.writeOffMode !== "TECH_CARD" && p.stockItem?.costKop != null ? Number(p.stockItem.costKop) : p.manualCostKop != null ? Number(p.manualCostKop) : null;
  return unitCost === null ? null : BigInt(Math.round((unitCost * qtyMilli) / 1000));
}

export async function outletWarehouse(outletId: string) {
  return db.warehouse.findFirst({ where: { outletId, isArchived: false }, orderBy: { createdAt: "asc" } });
}

export async function getReceiptFull(id: string) {
  return db.posReceipt.findUnique({ where: { id }, include: RECEIPT_INCLUDE });
}

export async function nextReceiptNumber(tx: Prisma.TransactionClient, shiftId: string) {
  const last = await tx.posReceipt.findFirst({ where: { shiftId }, orderBy: { number: "desc" }, select: { number: true } });
  return (last?.number ?? 0) + 1;
}

/** Выполнить фискализацию чека на сервере (эмулятор или ККТ в сети сервера) либо вернуть задание кассе. */
export async function fiscalizeReceipt(receiptId: string, operator: { name: string }) {
  const r = (await getReceiptFull(receiptId))!;
  const s = await atolSettings();
  const shift = await db.posShift.findUnique({ where: { id: r.shiftId }, select: { number: true } });
  const taskId = newId();
  const task = taskForReceipt(r, taskId, operator);
  await db.posReceipt.update({ where: { id: r.id }, data: { fiscalTaskId: taskId, fiscalMode: s.mode } });
  const f = await runFiscal(s, task, shift?.number ?? null);
  if (f.status === "DONE") await db.posReceipt.update({ where: { id: r.id }, data: fiscalData(f.result) });
  if (f.status === "FAILED") await db.posReceipt.update({ where: { id: r.id }, data: { status: "FAILED", fiscalError: f.error } });
  return f.status === "PENDING" ? f.task : null;
}

export async function createPosSale(actor: PosActor, input: z.infer<typeof posSaleSchema>) {
  const ctx = actor.cashier;
  const o = await outletOf(ctx, input.outletId);
  const existing = await db.posReceipt.findUnique({ where: { clientId: input.clientId }, include: RECEIPT_INCLUDE });
  if (existing) {
    if (existing.outletId !== o.id) throw conflict("Чек с этим идентификатором уже записан на другой точке");
    const s = await atolSettings();
    const task = existing.status === "PENDING" && s.mode === "browser" && existing.fiscalTaskId ? taskForReceipt(existing, existing.fiscalTaskId, operatorOf(actor)) : null;
    return { receipt: receiptDto(existing), task, duplicate: true };
  }
  const shift = await openShiftFor(o.id);
  const s = await atolSettings();

  const ids = [...new Set(input.lines.map((l) => l.productId))];
  const products = await db.product.findMany({ where: { id: { in: ids } }, include: { category: true, stockItem: true } });
  const pm = new Map(products.map((p) => [p.id, p]));
  const modMap = await loadProductModifiers(db, ids);
  // Чек, уже пробитый на ККТ в офлайне, принимается как есть: варианты берём по идентификаторам, правила не проверяем.
  const offlineOpts = input.fiscal ? await loadOptionsById(db, [...new Set(input.lines.flatMap((l) => l.modifierIds))]) : [];
  const cartLines = input.lines.map((l) => {
    const p = pm.get(l.productId);
    if (!p || !p.isActive) throw badRequest("Товар снят с продажи — обновите каталог кассы");
    if (p.outletIds.length && !p.outletIds.includes(o.id)) throw badRequest(`«${p.name}» не продаётся на этой точке`);
    const weighted = p.isWeighted || p.unit === "кг";
    if (!weighted && l.qtyMilli % 1000 !== 0) throw badRequest(`«${p.name}» продаётся поштучно`);
    const price = p.priceKop === null ? null : Number(p.priceKop);
    let opts: (ModOption & { groupId: string; groupName: string })[];
    if (input.fiscal) {
      opts = l.modifierIds.map((id) => offlineOpts.find((o) => o.id === id)).filter((o): o is (typeof offlineOpts)[number] => !!o);
      if (opts.length !== l.modifierIds.length) throw badRequest(`«${p.name}»: модификатор не найден`);
    } else {
      const groups = modMap.get(p.id) ?? [];
      const err = validateSelection(groups, l.modifierIds);
      if (err) throw badRequest(`«${p.name}»: ${err}`);
      opts = selectedOptions(groups, l.modifierIds);
    }
    // Чек, уже пробитый на ККТ в офлайне, записывается по ценам кассы, иначе сверяем с карточкой (с надбавками модификаторов).
    if (!input.fiscal && (price === null || unitPriceWith(price, opts) !== l.priceKop)) throw conflict(`Цена «${p.name}» изменилась — обновите каталог кассы`);
    // В чеке модификаторы — часть позиции: название с добавками, цена с надбавками (одна фискальная строка).
    return { productId: p.id, name: lineNameWith(p.name, opts), priceKop: l.priceKop, qtyMilli: l.qtyMilli, isWeighted: weighted, unit: weighted ? "кг" : p.unit, p, opts };
  });
  const t = priceCart(cartLines, { percentBp: input.discountBp, kop: input.discountKop });
  if (t.totalKop <= 0) throw badRequest("Сумма чека должна быть больше нуля");
  let approvedById: string | null = null;
  const bp = discountBp(t.subtotalKop, t.discountKop);
  if (bp > s.maxDiscountPercent * 100) approvedById = await approver(actor, o.legalEntityId, o.id, input.approval, `скидка ${bp / 100}% больше ${s.maxDiscountPercent}%`);
  let pay;
  try {
    pay = splitPayment(t.totalKop, { cardKop: input.cardKop, sbpKop: input.sbpKop, tenderedKop: input.tenderedKop });
  } catch (e) {
    throw badRequest((e as Error).message);
  }
  // Чек пробивается только после одобрения оплаты: безналичная часть должна быть закрыта платежами терминала и СБП.
  const legs = await preparePayLegs({ outlet: o, cardKop: pay.cardKop, sbpKop: pay.sbpKop, paymentIds: input.paymentIds, offline: input.offline || !!input.fiscal, cardRrn: input.cardRrn, cardAuthCode: input.cardAuthCode });
  let contact: string | null = null;
  if (input.customerContact) {
    contact = normalizeContact(input.customerContact);
    if (!contact) throw badRequest("Электронный чек: укажите e-mail или телефон в формате +7…");
  }
  const soldAt = input.soldAt ? new Date(input.soldAt) : new Date();
  const wh = await outletWarehouse(o.id);
  const date = parseDateOnly(todayMsk(soldAt));
  // Списание сырья по техкарте считаем заранее: себестоимость нужна самой продаже.
  const plans = await planLines(db, t.lines.map((l, i) => ({ productId: l.productId, qtyMilli: l.qtyMilli, modifiers: effectsOf(cartLines[i].opts) })), modesOf(products));

  const create = () => db.$transaction(async (tx) => {
    const number = await nextReceiptNumber(tx, shift.id);
    const receiptNo = `${shift.number}-${number}`;
    const sale = await tx.sale.create({
      data: {
        legalEntityId: o.legalEntityId, outletId: o.id, receiptNo, soldAt, totalKop: BigInt(t.totalKop), discountKop: BigInt(t.discountKop),
        paymentMethod: pay.method, isReturn: false, source: "POS", createdById: ctx.user.id,
        lines: {
          create: t.lines.map((l, i) => {
            const p = cartLines[i].p;
            return { productId: l.productId, name: p.name, category: p.category?.name ?? null, qtyMilli: l.qtyMilli, amountKop: BigInt(l.amountKop), costKop: lineCostKop(p, plans[i], l.qtyMilli) };
          }),
        },
      },
    });
    const receipt = await tx.posReceipt.create({
      data: {
        clientId: input.clientId, legalEntityId: o.legalEntityId, outletId: o.id, shiftId: shift.id, number, type: "SALE", status: "PENDING",
        cashierId: ctx.user.id, approvedById, saleId: sale.id, soldAt, subtotalKop: BigInt(t.subtotalKop), discountKop: BigInt(t.discountKop), totalKop: BigInt(t.totalKop),
        cashKop: BigInt(pay.cashKop), cardKop: BigInt(pay.cardKop), sbpKop: BigInt(pay.sbpKop), tenderedKop: BigInt(pay.tenderedKop), changeKop: BigInt(pay.changeKop),
        cardRrn: legs.rrn, cardAuthCode: legs.authCode, customerContact: contact, electronicOnly: input.electronicOnly && !!contact,
        offline: input.offline, fiscalMode: s.mode, fiscalTaskId: input.fiscalTaskId ?? null,
        ...(input.fiscal ? fiscalData(input.fiscal) : {}),
        lines: { create: t.lines.map((l, i) => ({ productId: l.productId, name: l.name, isWeighted: !!l.isWeighted, unit: l.unit ?? "шт", qtyMilli: l.qtyMilli, priceKop: BigInt(l.priceKop), discountKop: BigInt(l.discountKop), amountKop: BigInt(l.amountKop), sort: i, modifiers: { create: cartLines[i].opts.map((o, j) => ({ optionId: o.id, groupName: o.groupName, name: o.name, priceDeltaKop: BigInt(o.priceDeltaKop), sort: j })) } })) },
      },
    });
    await linkPayLegs(tx, legs, { outlet: o, receiptId: receipt.id, shiftId: shift.id, userId: ctx.user.id, purpose: "SALE" });
    // Списание готовой продукции со склада точки (остаток может уйти в минус — продажу не блокируем).
    if (wh) {
      const issue = new Map<string, number>();
      for (const c of cartLines) if (c.p.writeOffMode !== "TECH_CARD" && c.p.stockItem && !c.p.stockItem.isArchived) issue.set(c.p.stockItem.id, (issue.get(c.p.stockItem.id) ?? 0) + c.qtyMilli);
      for (const [itemId, qtyMilli] of issue) {
        await createFefoMovements(tx, { legalEntityId: o.legalEntityId, warehouseId: wh.id, itemId, type: "ISSUE", date, reason: `Продажа, чек ${receiptNo}`, posReceiptId: receipt.id, createdById: ctx.user.id }, qtyMilli);
      }
      // Изделия «по техкарте при продаже»: расход сырья, упаковки и заготовок.
      await postConsumption(tx, { legalEntityId: o.legalEntityId, warehouseId: wh.id, date, receiptId: receipt.id, receiptNo, userId: ctx.user.id, names: t.lines.map((l) => l.name), plans });
    }
    return receipt;
  });
  let receipt;
  for (let attempt = 0; ; attempt++) {
    try {
      receipt = await create();
      break;
    } catch (e) {
      if ((e as { code?: string }).code === "P2002" && attempt < 4) {
        const dup = await db.posReceipt.findUnique({ where: { clientId: input.clientId }, include: RECEIPT_INCLUDE });
        if (dup) {
          if (dup.outletId !== o.id) throw conflict("Чек с этим идентификатором уже записан на другой точке");
          return { receipt: receiptDto(dup), task: null, duplicate: true };
        }
        continue;
      }
      throw e;
    }
  }
  await audit(ctx, "pos.sale", "posReceipt", receipt.id, { summary: `${o.name}: чек ${shift.number}-${receipt.number}, ${t.totalKop / 100} ₽${input.offline ? " (из офлайна)" : ""}` });
  const task = input.fiscal ? null : await fiscalizeReceipt(receipt.id, operatorOf(actor));
  return { receipt: receiptDto((await getReceiptFull(receipt.id))!), task, duplicate: false };
}

export async function getPosReceipt(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "pos.use");
  const r = await getReceiptFull(id);
  if (!r) throw notFound("Чек не найден");
  await assertOutlet(ctx, r.outletId, r.legalEntityId);
  return receiptDto(r);
}

export async function listPosReceipts(ctx: AuthCtx, q: { shiftId?: string; outletId?: string; q?: string }) {
  assertPerm(ctx, "pos.use");
  const where: Prisma.PosReceiptWhereInput = { legalEntityId: { in: ctx.legalEntityIds } };
  if (q.shiftId) where.shiftId = q.shiftId;
  if (q.outletId) await assertOutlet(ctx, q.outletId);
  where.outletId = (await assignedOutlet(ctx))?.id ?? ctx.terminal?.outletId ?? q.outletId;
  if (q.q) {
    const m = /^(\d+)-(\d+)$/.exec(q.q.trim());
    if (m) Object.assign(where, { number: Number(m[2]), shift: { number: Number(m[1]) } });
    else if (/^\d+$/.test(q.q.trim())) where.OR = [{ number: Number(q.q.trim()) }, { fiscalDocNumber: Number(q.q.trim()) }];
  }
  const rows = await db.posReceipt.findMany({ where, include: { ...RECEIPT_INCLUDE, shift: { select: { number: true } } }, orderBy: { createdAt: "desc" }, take: 100 });
  return rows.map((r) => ({ ...receiptDto(r), shiftNumber: r.shift.number }));
}

/** Результат пробития от кассы (режим «ККТ на кассовом ПК»). */
export async function fiscalAck(actor: PosActor, kind: string, id: string, ack: z.infer<typeof fiscalAckSchema>) {
  const ctx = actor.cashier;
  if (kind === "receipt") {
    const r = await getReceiptFull(id);
    if (!r) throw notFound("Чек не найден");
    await assertOutlet(ctx, r.outletId, r.legalEntityId);
    if (r.status === "FISCALIZED" || r.status === "CANCELLED") return receiptDto(r);
    await db.posReceipt.update({ where: { id }, data: ack.ok && ack.result ? fiscalData(ack.result) : { status: "FAILED", fiscalError: (ack.error ?? "Ошибка ККТ").slice(0, 500) } });
    await logSync("atol", "receipt", ack.ok ? "OK" : "ERROR", ack.ok ? `Чек ${r.number}: ФД ${ack.result?.docNumber ?? "—"}` : ack.error ?? "Ошибка ККТ");
    return receiptDto((await getReceiptFull(id))!);
  }
  if (kind === "shift-open" || kind === "shift-close") {
    const sh = await shiftOf(ctx, id);
    const st = ack.ok ? "DONE" : "FAILED";
    await db.posShift.update({
      where: { id },
      data: kind === "shift-open" ? { openFiscalStatus: st, fiscalShiftNumber: ack.result?.shiftNumber ?? sh.fiscalShiftNumber, fiscalError: ack.error ?? null } : { closeFiscalStatus: st, fiscalError: ack.error ?? null },
    });
    return shiftDto(await shiftOf(ctx, id));
  }
  if (kind === "cash") {
    const op = await db.posCashOp.findUnique({ where: { id }, include: { shift: true } });
    if (!op) throw notFound("Операция не найдена");
    await assertOutlet(ctx, op.shift.outletId, op.shift.legalEntityId);
    await db.posCashOp.update({ where: { id }, data: { fiscalStatus: ack.ok ? "DONE" : "FAILED", fiscalError: ack.error ?? null } });
    return { ok: true };
  }
  throw badRequest("Неизвестный тип документа");
}

/** Повторить пробитие чека: сервер выполнит сам или вернёт новое задание кассе. */
export async function retryFiscal(actor: PosActor, id: string) {
  const r = await getReceiptFull(id);
  if (!r) throw notFound("Чек не найден");
  await assertOutlet(actor.cashier, r.outletId, r.legalEntityId);
  if (r.status === "FISCALIZED") throw conflict("Чек уже пробит");
  if (r.status === "CANCELLED") throw conflict("Чек аннулирован");
  await db.posReceipt.update({ where: { id }, data: { status: "PENDING", fiscalError: null } });
  const task = await fiscalizeReceipt(id, operatorOf(actor));
  return { receipt: receiptDto((await getReceiptFull(id))!), task };
}

/** Аннулировать чек, который ещё не пробит в ККТ: продажа и списание отменяются. */
export async function cancelReceipt(actor: PosActor, id: string, input: z.infer<typeof posCancelSchema>) {
  const r = await getReceiptFull(id);
  if (!r) throw notFound("Чек не найден");
  await assertOutlet(actor.cashier, r.outletId, r.legalEntityId);
  if (r.status === "FISCALIZED") throw conflict("Чек уже пробит в ККТ — оформите возврат");
  if (r.status === "CANCELLED") throw conflict("Чек уже аннулирован");
  if (r.payKind === "SETTLEMENT" || r.payKind === "PREPAY_REFUND") throw conflict("Чек расчёта по заказу нельзя аннулировать — повторите пробитие в списке чеков");
  const approvedById = await approver(actor, r.legalEntityId, r.outletId, input.approval, "аннулирование чека");
  // Безналичная часть аннулируемого чека возвращается через тех же провайдеров: оплата банком уже прошла, а чека не будет.
  const sbpPart = Number(r.sbpKop), cardPart = Number(r.cardKop) - sbpPart;
  const refundTxIds = cardPart + sbpPart > 0
    ? await refundThroughProviders({ key: `cancel-${id}`, outlet: { id: r.outletId, legalEntityId: r.legalEntityId }, shiftId: r.shiftId, userId: actor.cashier.user.id, purpose: "REFUND", approvedById, sourceReceiptIds: [id], cardKop: cardPart, sbpKop: sbpPart, legacyRrn: r.cardRrn })
    : [];
  await db.$transaction(async (tx) => {
    await linkRefundTxs(tx, refundTxIds, id, r.shiftId);
    if (r.payKind === "PREPAYMENT") {
      // Предоплата не принята: убираем платёж по заказу и пересчитываем остаток.
      await tx.orderPayment.deleteMany({ where: { receiptId: id } });
      if (r.orderId) await recomputeOrderPay(tx, r.orderId);
    }
    await tx.stockMovement.deleteMany({ where: { posReceiptId: id } });
    await tx.posReceipt.update({ where: { id }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: input.reason, approvedById, saleId: null } });
    if (r.saleId) await tx.sale.delete({ where: { id: r.saleId } });
  });
  await audit(actor.cashier, "pos.receipt.cancelled", "posReceipt", id, { summary: `Аннулирован чек ${r.number} на ${Number(r.totalKop) / 100} ₽: ${input.reason}` });
  void notifyOwnerRefund({ legalEntityId: r.legalEntityId, kind: "CANCEL", receiptNumber: r.number, amountKop: Number(r.totalKop), reason: input.reason, cashierName: actor.cashier.user.name });
  return receiptDto((await getReceiptFull(id))!);
}

/** Возврат по пробитому чеку (полный или частичный) в текущей открытой смене точки. */
export async function refundReceipt(actor: PosActor, id: string, input: z.infer<typeof posRefundSchema>) {
  const ctx = actor.cashier;
  const orig = await getReceiptFull(id);
  if (!orig) throw notFound("Чек не найден");
  await assertOutlet(ctx, orig.outletId, orig.legalEntityId);
  const dup = await db.posReceipt.findUnique({ where: { clientId: input.clientId }, include: RECEIPT_INCLUDE });
  if (dup) {
    if (dup.outletId !== orig.outletId || dup.refundOfId !== orig.id) throw conflict("Этот идентификатор уже использован для другого чека");
    return { receipt: receiptDto(dup), task: null, duplicate: true };
  }
  if (orig.type !== "SALE") throw badRequest("Возврат оформляется только по чеку продажи");
  if (orig.payKind === "PREPAYMENT") throw badRequest("Это чек предоплаты по заказу. Возврат предоплаты оформляется отменой заказа на кассе («Заказы» → заказ → «Отменить с возвратом»)");
  if (orig.payKind === "SETTLEMENT") throw badRequest("Это чек окончательного расчёта по заказу: возврат по нему в этой версии оформляется вручную через руководителя");
  if (orig.status !== "FISCALIZED") throw conflict("Чек не пробит в ККТ — его можно аннулировать, а не вернуть");
  const shift = await openShiftFor(orig.outletId);
  const refunded = refundedQty(orig);
  const lines = input.lines.map((x, i) => {
    const l = orig.lines.find((y) => y.id === x.lineId);
    if (!l) throw badRequest("Позиция не из этого чека");
    const done = refunded.get(l.id) ?? { qty: 0, amount: 0 };
    const left = l.qtyMilli - done.qty;
    if (x.qtyMilli > left) throw badRequest(`«${l.name}»: можно вернуть не больше ${left / 1000} ${l.unit}`);
    if (!l.isWeighted && x.qtyMilli % 1000 !== 0) throw badRequest(`«${l.name}» возвращается поштучно`);
    const amount = x.qtyMilli === left ? Number(l.amountKop) - done.amount : Math.round((Number(l.amountKop) * x.qtyMilli) / l.qtyMilli);
    return { l, qtyMilli: x.qtyMilli, amountKop: amount, sort: i };
  });
  const totalKop = lines.reduce((a, x) => a + x.amountKop, 0);
  if (totalKop <= 0) throw badRequest("Сумма возврата должна быть больше нуля");
  const s = await atolSettings();
  const approvedById = totalKop <= s.refundNoApprovalKop && s.refundNoApprovalKop > 0 ? null : await approver(actor, orig.legalEntityId, orig.outletId, input.approval, "возврат");
  const live = orig.refunds.filter((x) => x.status !== "CANCELLED");
  // Безналичная часть возвращается тем же способом, которым платили: карта — на карту, СБП — по СБП, остальное — наличными.
  const ch = refundChannels(totalKop, { cardKop: Number(orig.cardKop), sbpKop: Number(orig.sbpKop), cashKop: Number(orig.cashKop) }, { cardKop: live.reduce((a, x) => a + Number(x.cardKop), 0), sbpKop: live.reduce((a, x) => a + Number(x.sbpKop), 0) });
  const split = { cardKop: ch.cardKop + ch.sbpKop, sbpKop: ch.sbpKop, cashKop: ch.cashKop };
  const wh = await outletWarehouse(orig.outletId);
  const products = await db.product.findMany({ where: { id: { in: lines.map((x) => x.l.productId).filter((v): v is string => !!v) } }, include: { stockItem: true, category: true } });
  const pm = new Map(products.map((p) => [p.id, p]));
  const now = new Date();
  // Сырьё по строкам, проданным «по техкарте», возвращается в той же доле; остальное — готовое изделие, как раньше.
  const rplans = await planRefund(db, lines.map((x) => ({ origLineId: x.l.id, origQtyMilli: x.l.qtyMilli, returnQtyMilli: x.qtyMilli })));
  const issued = new Set((await db.stockMovement.findMany({ where: { posReceiptId: orig.id, type: "ISSUE" }, select: { itemId: true } })).map((m) => m.itemId));
  const refundCost = (x: (typeof lines)[number], i: number) => {
    if (rplans[i].items.length) return rplans[i].costKop === null ? null : BigInt(rplans[i].costKop!);
    const p = x.l.productId ? pm.get(x.l.productId) : undefined;
    return p ? lineCostKop(p, undefined, x.qtyMilli) : null;
  };
  // Деньги возвращаем у банка до создания чека возврата: если банк отказал, чек не создаётся и покупатель знает, что денег нет.
  const refundTxIds = await refundThroughProviders({
    key: input.clientId, outlet: { id: orig.outletId, legalEntityId: orig.legalEntityId }, shiftId: shift.id, userId: ctx.user.id, purpose: "REFUND", approvedById,
    sourceReceiptIds: [orig.id], cardKop: ch.cardKop, sbpKop: ch.sbpKop, legacyRrn: orig.cardRrn,
  });
  const receipt = await db.$transaction(async (tx) => {
    const number = await nextReceiptNumber(tx, shift.id);
    const receiptNo = `${shift.number}-${number}`;
    const sale = await tx.sale.create({
      data: {
        legalEntityId: orig.legalEntityId, outletId: orig.outletId, receiptNo, soldAt: now, totalKop: BigInt(totalKop), discountKop: BigInt(0),
        paymentMethod: paymentMethodOf(split), isReturn: true, source: "POS", createdById: ctx.user.id,
        lines: { create: lines.map((x, i) => ({ productId: x.l.productId, name: x.l.name, category: x.l.productId ? pm.get(x.l.productId)?.category?.name ?? null : null, qtyMilli: x.qtyMilli, amountKop: BigInt(x.amountKop), costKop: refundCost(x, i) })) },
      },
    });
    const rec = await tx.posReceipt.create({
      data: {
        clientId: input.clientId, legalEntityId: orig.legalEntityId, outletId: orig.outletId, shiftId: shift.id, number, type: "REFUND", status: "PENDING",
        cashierId: ctx.user.id, approvedById, refundOfId: orig.id, saleId: sale.id, soldAt: now, subtotalKop: BigInt(totalKop), totalKop: BigInt(totalKop),
        cashKop: BigInt(split.cashKop), cardKop: BigInt(split.cardKop), sbpKop: BigInt(split.sbpKop), tenderedKop: BigInt(split.cashKop), customerContact: orig.customerContact, fiscalMode: s.mode,
        cancelReason: input.reason ?? null,
        lines: { create: lines.map((x) => ({ productId: x.l.productId, name: x.l.name, isWeighted: x.l.isWeighted, unit: x.l.unit, qtyMilli: x.qtyMilli, priceKop: x.l.priceKop, amountKop: BigInt(x.amountKop), refundOfLineId: x.l.id, sort: x.sort, modifiers: { create: x.l.modifiers.map((m) => ({ optionId: m.optionId, groupName: m.groupName, name: m.name, priceDeltaKop: m.priceDeltaKop, sort: m.sort })) } })) },
      },
    });
    await linkRefundTxs(tx, refundTxIds, rec.id, shift.id);
    await postRefundConsumption(tx, { legalEntityId: orig.legalEntityId, date: parseDateOnly(todayMsk(now)), receiptId: rec.id, receiptNo, userId: ctx.user.id, plans: rplans, names: lines.map((x) => x.l.name) });
    if (wh) {
      for (const [i, x] of lines.entries()) {
        if (rplans[i].items.length) continue;
        const pr = x.l.productId ? pm.get(x.l.productId) : undefined;
        const item = pr?.stockItem;
        // Готовое изделие возвращаем, если оно было списано при продаже либо товар и сейчас на складе готовой продукции.
        if (item && (pr!.writeOffMode !== "TECH_CARD" || issued.has(item.id))) await tx.stockMovement.create({ data: { legalEntityId: orig.legalEntityId, warehouseId: wh.id, itemId: item.id, type: "RECEIPT", qtyMilli: x.qtyMilli, date: parseDateOnly(todayMsk(now)), reason: `Возврат покупателя, чек ${receiptNo}`, posReceiptId: rec.id, createdById: ctx.user.id } });
      }
    }
    return rec;
  });
  await audit(ctx, "pos.refund", "posReceipt", receipt.id, { summary: `Возврат ${totalKop / 100} ₽ по чеку ${orig.number}${input.reason ? `: ${input.reason}` : ""}` });
  const task = await fiscalizeReceipt(receipt.id, operatorOf(actor));
  return { receipt: receiptDto((await getReceiptFull(receipt.id))!), task, duplicate: false };
}

// ───────────────────────── Старт терминала ─────────────────────────

export async function posBootstrap(actor: PosActor, outletId: string | null) {
  const ctx = actor.session;
  const point = await assignedOutlet(ctx);
  // На кассе точки и в кабинете управляющего доступны только назначенные точки.
  const outlets = await db.outlet.findMany({ where: { legalEntityId: { in: ctx.legalEntityIds }, status: { not: "CLOSED" }, AND: [...(point ? [{ id: point.id }] : []), ...(ctx.terminal ? [{ id: ctx.terminal.outletId }] : [])] }, orderBy: { name: "asc" }, select: { id: true, name: true, legalEntityId: true } });
  const term = ctx.terminal ? await db.posTerminal.findUnique({ where: { id: ctx.terminal.id }, select: { id: true, name: true, idleLockMin: true } }) : null;
  const oid = outlets.some((o) => o.id === outletId) ? outletId! : outlets[0]?.id ?? null;
  const s = await atolSettings();
  const [shift, cashiers, catalog, me] = await Promise.all([
    oid ? currentShift(ctx, oid) : null,
    oid ? listCashiers(ctx, oid) : [],
    oid ? posCatalog(ctx, oid) : { groups: [], products: [], loadedAt: new Date().toISOString() },
    db.user.findUnique({ where: { id: actor.cashier.user.id }, select: { posPinHash: true } }),
  ]);
  return {
    outlets: outlets.map((o) => ({ id: o.id, name: o.name })),
    outletId: oid,
    shift,
    cashiers,
    catalog,
    cashier: { id: actor.cashier.user.id, name: actor.cashier.user.name, canApprove: actor.cashier.permissions.has("pos.approve"), hasPin: !!me?.posPinHash },
    sessionUser: { id: ctx.user.id, name: ctx.user.name, canManageUsers: ctx.permissions.has("users.manage"), canSettings: ctx.permissions.has("integrations.manage") },
    settings: { mode: s.mode, baseUrl: s.mode === "browser" ? s.baseUrl : null, maxDiscountPercent: s.maxDiscountPercent, printPaper: s.printPaper, timeoutMs: s.timeoutMs, taxationType: s.taxationType, vat: s.vat, ffd: s.ffd, operatorInn: s.operatorInn, refundNoApprovalKop: s.refundNoApprovalKop },
    cashierAuthenticated: actor.cashierAuthenticated,
    gate: actor.cashierAuthenticated || !oid ? null : await cashierGate(ctx, oid, cashiers.length, !!me?.posPinHash && actor.cashier.user.id === ctx.user.id),
    payments: oid ? await paymentsForPos(oid) : null,
    demo: isDemo(),
    /** Касса точки: вход с экрана «Добро пожаловать», выход после Z-отчёта, блокировка при простое. */
    terminal: term ? { id: term.id, name: term.name, idleLockMin: term.idleLockMin, pinSession: !!ctx.viaPin } : null,
    canTerminals: canManageTerminal(ctx),
    /** Разделы поверх кассы: по правам сессии (мессенджер и разделы открываются под ней). */
    nav: posNav(ctx.permissions),
  };
}

/**
 * Почему касса в кабинете закрыта экраном «Кто за кассой?» и что может сделать текущий пользователь (QA11-BUG-2).
 * no_cashiers_with_pin — на точке ни у кого нет PIN: свой PIN задаётся через POST /pos/pin, затем вход POST /pos/cashier.
 */
async function cashierGate(ctx: AuthCtx, outletId: string, cashiersWithPin: number, selfHasPin: boolean) {
  const self = await db.user.findFirst({ where: { ...(await cashierWhere(ctx, outletId)), id: ctx.user.id }, select: { id: true } });
  return {
    code: cashiersWithPin ? ("pick_cashier" as const) : ("no_cashiers_with_pin" as const),
    selfCanCashier: !!self && ctx.permissions.has("pos.use"),
    selfHasPin,
    canSetOwnPin: ctx.permissions.has("pos.use"),
    canAssignPins: ctx.permissions.has("users.manage"),
  };
}

/** Сотрудники для назначения PIN (для users.manage). */
export async function pinCandidates(ctx: AuthCtx) {
  assertPerm(ctx, "users.manage");
  const users = await db.user.findMany({ where: { isActive: true }, include: { permissions: true }, orderBy: { name: "asc" } });
  return users
    .filter((u) => resolvePermissions(u.role as RoleCode, u.permissions).has("pos.use"))
    .map((u) => ({ id: u.id, name: u.name, role: u.role, hasPin: !!u.posPinHash }));
}
