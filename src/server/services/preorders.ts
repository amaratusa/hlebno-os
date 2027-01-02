import { creditOrderBonusesTx } from "./site-api";
import { syncOrderTelegramStatus } from "@/server/site/telegram-order-status";
import { assertOutlet } from "../auth/outlet-scope";
import { db } from "../db";
import { audit } from "../audit";
import { assertAnyPerm, assertEntity, assertPerm, type AuthCtx } from "../auth/context";
import { badRequest, conflict, notFound } from "../errors";
import { todayMsk, parseDateOnly } from "@/lib/dates";
import { normalizeContact, paymentMethodOf, refundChannels, splitPayment } from "@/lib/pos/calc";
import {
  calcOrderTotals, deliveryFee, orderReceiptLines, prepayMethodFor, prepaymentReceiptLines, settlementPlan,
  type FiscalLineDraft, type OrderLineCalc,
} from "@/lib/pos/preorder";
import { lineCostKop } from "./pos";
import { modesOf, planLines, postConsumption } from "./sale-consumption";
import { approver, atolSettings, fiscalizeReceipt, getReceiptFull, listCashiers, nextReceiptNumber, openShiftFor, operatorOf, outletOf, outletWarehouse, receiptDto, RECEIPT_INCLUDE, type PosActor } from "./pos";
import { linkPayLegs, linkRefundTxs, preparePayLegs, refundThroughProviders } from "./payment-legs";
import { paymentsForPos } from "./payment-core";
import { orderPayInclude, orderView, payOf, recomputeOrderPay } from "./order-pay";
import { createFefoMovements } from "./stock-batches";
import type { Prisma } from "@/generated/prisma/client";
import type { z } from "zod";
import type { orderAssembleSchema, orderCancelRefundSchema, orderPrepaySchema, orderSettleSchema } from "@/lib/schemas-pos";

const FULL_INCLUDE = {
  outlet: { select: { id: true, name: true } },
  customer: { select: { id: true, name: true, phone: true } },
  zone: true,
  promoCode: { select: { id: true, code: true, discountBp: true } },
  lines: { include: { product: { select: { isWeighted: true, unit: true, needsKitchen: true } } }, orderBy: { id: "asc" } },
  delivery: true,
  ...orderPayInclude,
} satisfies Prisma.OrderInclude;
type OrderFull = Prisma.OrderGetPayload<{ include: typeof FULL_INCLUDE }>;

async function loadFull(id: string): Promise<OrderFull> {
  const o = await db.order.findUnique({ where: { id }, include: FULL_INCLUDE });
  if (!o || o.deliverySimulation) throw notFound("Заказ не найден");
  return o;
}

/** Заказ для кассы и карточки: строки с признаком весового товара, состояние оплаты, платежи с чеками. */
function posOrderDto(o: OrderFull) {
  const { zone, promoCode, ...rest } = o;
  return {
    ...orderView({ ...rest }),
    needsKitchen: o.lines.some((l) => !!l.product?.needsKitchen),
    zone: zone ? { id: zone.id, name: zone.name, priceKop: Number(zone.priceKop), freeFromKop: zone.freeFromKop == null ? null : Number(zone.freeFromKop) } : null,
    promoCode: promoCode ? { id: promoCode.id, code: promoCode.code, discountBp: promoCode.discountBp ?? null } : null,
    lines: o.lines.map((l) => ({
      id: l.id, productId: l.productId, name: l.name, qtyMilli: l.qtyMilli, packedQtyMilli: l.packedQtyMilli, priceKop: Number(l.priceKop), amountKop: Number(l.amountKop),
      isWeighted: !!(l.product?.isWeighted || l.product?.unit === "кг"),
      needsKitchen: !!l.product?.needsKitchen,
    })),
  };
}

async function orderDtoById(id: string) {
  return posOrderDto(await loadFull(id));
}

const ACTIVE_GUARD = (o: { status: string; settledAt: Date | null }) => {
  if (o.status === "CANCELLED") throw conflict("Заказ отменён");
  if (o.status === "DONE" || o.settledAt) throw conflict("Заказ уже выдан и рассчитан");
};

/** Строки заказа для расчёта: фактическое количество, если заказ собран. */
function calcLines(o: OrderFull): OrderLineCalc[] {
  return o.lines.map((l) => ({
    name: l.name, productId: l.productId, priceKop: Number(l.priceKop), qtyMilli: l.qtyMilli, packedQtyMilli: l.packedQtyMilli,
    isWeighted: !!(l.product?.isWeighted || l.product?.unit === "кг"), unit: l.product?.unit === "кг" || l.product?.isWeighted ? "кг" : l.product?.unit ?? "шт",
  }));
}

/**
 * Позиции чека по заказу. Сумма строк обязана равняться сумме заказа; если в данных заказа есть расхождение
 * (ручная правка суммы), чек пробивается одной позицией «Заказ №…» на сумму заказа.
 */
function receiptLinesFor(o: OrderFull): { lines: FiscalLineDraft[]; subtotalKop: number; discountKop: number; consistent: boolean } {
  const { lines, totals } = orderReceiptLines(calcLines(o), { discountKop: Number(o.discountKop), deliveryFeeKop: Number(o.deliveryFeeKop) });
  if (totals.totalKop === Number(o.totalKop) && lines.length) return { lines, subtotalKop: totals.subtotalKop, discountKop: totals.discountKop, consistent: true };
  const total = Number(o.totalKop);
  return {
    lines: [{ productId: null, name: `Заказ №${o.number}`, isWeighted: false, unit: "шт", qtyMilli: 1000, priceKop: total, discountKop: 0, amountKop: total }],
    subtotalKop: total, discountKop: 0, consistent: false,
  };
}

function checkOutlet(o: OrderFull, outletId: string) {
  if (o.outletId && o.outletId !== outletId) throw conflict(`Заказ оформлен на точку «${o.outlet?.name ?? "другую"}» — расчёт проводится на её кассе`);
}

function contactOf(v: string | null | undefined) {
  if (!v) return null;
  const c = normalizeContact(v);
  if (!c) throw badRequest("Электронный чек: укажите e-mail или телефон в формате +7…");
  return c;
}

type ReceiptOut = { receipt: ReturnType<typeof receiptDto>; task: Awaited<ReturnType<typeof fiscalizeReceipt>> };

async function finalize(actor: PosActor, receiptIds: string[]): Promise<ReceiptOut[]> {
  const out: ReceiptOut[] = [];
  for (const id of receiptIds) {
    const task = await fiscalizeReceipt(id, operatorOf(actor));
    out.push({ receipt: receiptDto((await getReceiptFull(id))!), task });
  }
  return out;
}

/** Сколько предоплаты по заказу принято по СБП (за вычетом возвратов): безналичные в журнале хранятся вместе, СБП — отдельным полем. */
const prepaidSbpOf = (payments: { kind: string; sbpKop: bigint }[]) => payments.reduce((a, p) => a + (p.kind === "PREPAYMENT" ? Number(p.sbpKop) : p.kind === "REFUND" ? -Number(p.sbpKop) : 0), 0);

/** Возврат предоплаты по каналам: карта и СБП возвращаются тем же способом, остаток — наличными. */
function prepayRefundChannels(order: { payments: { kind: string; sbpKop: bigint }[] }, state: { prepaidCardKop: number; prepaidCashKop: number }, refundKop: number) {
  const sbp = Math.max(0, prepaidSbpOf(order.payments));
  const ch = refundChannels(refundKop, { cardKop: state.prepaidCardKop, sbpKop: Math.min(sbp, state.prepaidCardKop), cashKop: state.prepaidCashKop });
  return { ch, split: { cardKop: ch.cardKop + ch.sbpKop, sbpKop: ch.sbpKop, cashKop: ch.cashKop } };
}

const prepayReceiptIds = (order: { payments: { kind: string; receiptId: string }[] }) => order.payments.filter((p) => p.kind === "PREPAYMENT").map((p) => p.receiptId);

const isUniqueError = (e: unknown) => (e as { code?: string }).code === "P2002";

// ───────────────────────── Список и карточка ─────────────────────────

/** Заказы для кассы точки: открытые и закрытые за последние сутки. */
export async function posOrders(ctx: AuthCtx, outletId: string) {
  assertPerm(ctx, "pos.use");
  const o = await outletOf(ctx, outletId);
  const since = new Date(Date.now() - 24 * 3600 * 1000);
  const rows = await db.order.findMany({
    where: {
      legalEntityId: o.legalEntityId, deliverySimulation: false,
      AND: [{ OR: ctx.user.role === "OUTLET_MANAGER" ? [{ outletId }] : [{ outletId }, { outletId: null }] }, { OR: [{ status: { notIn: ["DONE", "CANCELLED"] } }, { updatedAt: { gte: since } }] }],
    },
    include: FULL_INCLUDE,
    orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { number: "desc" }],
    take: 200,
  });
  return rows.map(posOrderDto);
}

export async function posOrder(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "pos.use");
  const o = await loadFull(id);
  await assertOutlet(ctx, o.outletId, o.legalEntityId);
  return posOrderDto(o);
}

/** Контекст для оплаты заказа вне кассы (карточка заказа): режим ККТ, открытая смена, кто может подтверждать. */
export async function orderPosContext(ctx: AuthCtx, outletId: string) {
  assertPerm(ctx, "pos.use");
  const o = await outletOf(ctx, outletId);
  const [s, shift, cashiers] = await Promise.all([
    atolSettings(),
    db.posShift.findFirst({ where: { outletId, status: "OPEN" }, select: { id: true, number: true } }),
    listCashiers(ctx, outletId),
  ]);
  return {
    outlet: { id: o.id, name: o.name },
    emulated: s.mode === "emulator",
    canApprove: ctx.permissions.has("pos.approve"),
    approvers: cashiers.filter((c) => c.canApprove).map((c) => ({ id: c.id, name: c.name })),
    shift: shift ? { id: shift.id, number: shift.number } : null,
    payments: await paymentsForPos(outletId),
    settings: { mode: s.mode, baseUrl: s.mode === "browser" ? s.baseUrl : null, timeoutMs: s.timeoutMs, taxationType: s.taxationType, vat: s.vat, ffd: s.ffd, operatorInn: s.operatorInn, printPaper: s.printPaper },
  };
}

// ───────────────────────── Предоплата ─────────────────────────

export async function takePrepayment(actor: PosActor, orderId: string, input: z.infer<typeof orderPrepaySchema>) {
  const ctx = actor.cashier;
  const dup = await db.posReceipt.findUnique({ where: { clientId: input.clientId }, include: RECEIPT_INCLUDE });
  const order = await loadFull(orderId);
  await assertOutlet(ctx, order.outletId, order.legalEntityId);
  if (dup) {
    await assertOutlet(ctx, dup.outletId, dup.legalEntityId);
    if (dup.orderId !== order.id || dup.cashierId !== ctx.user.id) throw conflict("Идентификатор чека уже используется");
    return { receipts: [{ receipt: receiptDto(dup), task: null }], order: await orderDtoById(orderId), duplicate: true };
  }
  ACTIVE_GUARD(order);
  const outlet = await outletOf(ctx, input.outletId);
  assertEntity(ctx, outlet.legalEntityId);
  checkOutlet(order, outlet.id);
  const state = payOf(order);
  if (order.paymentStatus === "PAID" && !order.payments.length) throw conflict("Заказ уже отмечен оплаченным вне кассы — предоплата не нужна");
  const total = Number(order.totalKop);
  if (total <= 0) throw badRequest("В заказе нет суммы к оплате");
  if (input.amountKop > state.remainingKop) throw badRequest(`Предоплата не может быть больше остатка к оплате (${(state.remainingKop / 100).toFixed(2)} ₽)`);
  let pay;
  try {
    pay = splitPayment(input.amountKop, { cardKop: input.cardKop, sbpKop: input.sbpKop, tenderedKop: input.tenderedKop });
  } catch (e) {
    throw badRequest((e as Error).message);
  }
  const legs = await preparePayLegs({ outlet, cardKop: pay.cardKop, sbpKop: pay.sbpKop, paymentIds: input.paymentIds, offline: false, cardRrn: input.cardRrn, cardAuthCode: input.cardAuthCode });
  const contact = contactOf(input.customerContact);
  const shift = await openShiftFor(outlet.id);
  const s = await atolSettings();
  const method = prepayMethodFor(input.amountKop, total, state.prepaidKop);
  const lines = prepaymentReceiptLines(receiptLinesFor(order).lines, input.amountKop, `Предоплата по заказу №${order.number}`);

  let receipt;
  try {
    receipt = await db.$transaction(async (tx) => {
      const number = await nextReceiptNumber(tx, shift.id);
      const rec = await tx.posReceipt.create({
        data: {
          clientId: input.clientId, legalEntityId: outlet.legalEntityId, outletId: outlet.id, shiftId: shift.id, number, type: "SALE", status: "PENDING", payKind: "PREPAYMENT",
          orderId: order.id, prepayMethod: method, cashierId: ctx.user.id, soldAt: new Date(), subtotalKop: BigInt(input.amountKop), totalKop: BigInt(input.amountKop),
          cashKop: BigInt(pay.cashKop), cardKop: BigInt(pay.cardKop), sbpKop: BigInt(pay.sbpKop), tenderedKop: BigInt(pay.tenderedKop), changeKop: BigInt(pay.changeKop),
          cardRrn: legs.rrn, cardAuthCode: legs.authCode, customerContact: contact, electronicOnly: input.electronicOnly && !!contact, fiscalMode: s.mode,
          lines: { create: lines.map((l, i) => ({ productId: l.productId, name: l.name, isWeighted: l.isWeighted, unit: l.unit, qtyMilli: l.qtyMilli, priceKop: BigInt(l.priceKop), discountKop: BigInt(0), amountKop: BigInt(l.amountKop), sort: i })) },
        },
      });
      await tx.orderPayment.create({
        data: { orderId: order.id, kind: "PREPAYMENT", amountKop: BigInt(input.amountKop), cashKop: BigInt(pay.cashKop), cardKop: BigInt(pay.cardKop), sbpKop: BigInt(pay.sbpKop), receiptId: rec.id, shiftId: shift.id, outletId: outlet.id, createdById: ctx.user.id },
      });
      await linkPayLegs(tx, legs, { outlet, receiptId: rec.id, shiftId: shift.id, userId: ctx.user.id, purpose: "PREPAYMENT" });
      await recomputeOrderPay(tx, order.id);
      return rec;
    });
  } catch (e) {
    if (isUniqueError(e)) {
      const again = await db.posReceipt.findUnique({ where: { clientId: input.clientId }, include: RECEIPT_INCLUDE });
      if (again) return { receipts: [{ receipt: receiptDto(again), task: null }], order: await orderDtoById(orderId), duplicate: true };
    }
    throw e;
  }
  await audit(ctx, "order.prepayment", "order", order.id, { summary: `Заказ №${order.number}: предоплата ${input.amountKop / 100} ₽ (${method}), чек ${shift.number}-${receipt.number}` });
  const receipts = await finalize(actor, [receipt.id]);
  return { receipts, order: await orderDtoById(orderId), duplicate: false };
}

// ───────────────────────── Сборка по фактическому весу ─────────────────────────

export async function assembleOrder(ctx: AuthCtx, orderId: string, input: z.infer<typeof orderAssembleSchema>) {
  assertAnyPerm(ctx, "pos.use", "orders.edit");
  const order = await loadFull(orderId);
  await assertOutlet(ctx, order.outletId, order.legalEntityId);
  ACTIVE_GUARD(order);
  const packed = new Map<string, number>();
  for (const x of input.lines) {
    const l = order.lines.find((y) => y.id === x.lineId);
    if (!l) throw badRequest("Позиция не из этого заказа");
    const weighted = !!(l.product?.isWeighted || l.product?.unit === "кг");
    if (!weighted && x.packedQtyMilli % 1000 !== 0) throw badRequest(`«${l.name}» собирается поштучно`);
    if (x.packedQtyMilli > Math.max(l.qtyMilli * 3, weighted ? 5000 : 10_000)) throw badRequest(`«${l.name}»: фактическое количество слишком большое — проверьте ввод`);
    packed.set(l.id, x.packedQtyMilli);
  }
  const lines = calcLines(order).map((l, i) => (packed.has(order.lines[i].id) ? { ...l, packedQtyMilli: packed.get(order.lines[i].id)! } : l));
  // Процент промокода пересчитывается по фактическому весу, фиксированная скидка сохраняется (не больше суммы товаров).
  const bp = order.promoCode?.discountBp ?? null;
  const first = calcOrderTotals(lines, { discountKop: Number(order.discountKop), discountBp: bp, deliveryFeeKop: 0 });
  const goods = first.subtotalKop - first.discountKop;
  const zone = order.isDelivery ? order.zone : null;
  let fee = Number(order.deliveryFeeKop);
  if (zone && (fee === Number(zone.priceKop) || fee === 0)) fee = deliveryFee({ priceKop: Number(zone.priceKop), freeFromKop: zone.freeFromKop == null ? null : Number(zone.freeFromKop) }, goods);
  const totals = calcOrderTotals(lines, { discountKop: Number(order.discountKop), discountBp: bp, deliveryFeeKop: fee });
  const before = Number(order.totalKop);
  await db.$transaction(async (tx) => {
    for (const [i, l] of totals.lines.entries()) {
      const src = order.lines[i];
      if (!packed.has(src.id)) continue;
      await tx.orderLine.update({ where: { id: src.id }, data: { packedQtyMilli: l.qtyUsedMilli, amountKop: BigInt(l.grossKop) } });
    }
    await tx.order.update({
      where: { id: order.id },
      data: {
        totalKop: BigInt(totals.totalKop), discountKop: BigInt(totals.discountKop), deliveryFeeKop: BigInt(totals.deliveryFeeKop),
        orderedTotalKop: order.orderedTotalKop ?? BigInt(before), assembledAt: new Date(), assembledById: ctx.user.id,
        ...(["NEW", "CONFIRMED", "IN_PRODUCTION"].includes(order.status) ? { status: "READY" as const } : {}),
      },
    });
    await recomputeOrderPay(tx, order.id);
  });
  await audit(ctx, "order.assembled", "order", order.id, { summary: `Заказ №${order.number}: сборка по факту, ${before / 100} → ${totals.totalKop / 100} ₽` });
  return orderDtoById(order.id);
}

// ───────────────────────── Окончательный расчёт ─────────────────────────

export async function settleOrder(actor: PosActor, orderId: string, input: z.infer<typeof orderSettleSchema>) {
  const ctx = actor.cashier;
  const dup = await db.posReceipt.findUnique({ where: { clientId: input.clientId }, include: RECEIPT_INCLUDE });
  const order = await loadFull(orderId);
  await assertOutlet(ctx, order.outletId, order.legalEntityId);
  if (dup) {
    await assertOutlet(ctx, dup.outletId, dup.legalEntityId);
    if (dup.orderId !== order.id || dup.cashierId !== ctx.user.id) throw conflict("Идентификатор чека уже используется");
    return { receipts: [{ receipt: receiptDto(dup), task: null }], order: await orderDtoById(orderId), duplicate: true };
  }
  ACTIVE_GUARD(order);
  const outlet = await outletOf(ctx, input.outletId);
  checkOutlet(order, outlet.id);
  if (order.paymentStatus === "PAID" && !order.payments.length) throw conflict("Заказ отмечен оплаченным вне кассы — закройте его кнопкой «Выдан» в карточке заказа");
  const total = Number(order.totalKop);
  if (total <= 0) throw badRequest("Сумма заказа равна нулю — отмените заказ");
  const state = payOf(order);
  const plan = settlementPlan(total, state.prepaidKop);
  let pay: ReturnType<typeof splitPayment> = { cashKop: 0, cardKop: 0, sbpKop: 0, tenderedKop: 0, changeKop: 0, method: "CASH" };
  if (plan.dueKop > 0) {
    try {
      pay = splitPayment(plan.dueKop, { cardKop: input.cardKop, sbpKop: input.sbpKop, tenderedKop: input.tenderedKop });
    } catch (e) {
      throw badRequest((e as Error).message);
    }
  } else if (input.cardKop > 0) throw badRequest("Доплата не нужна — картой списывать нечего");
  const contact = contactOf(input.customerContact);
  const s = await atolSettings();
  // Переплата (заказ собран легче, чем оплачен): возврат разницы — отдельным чеком, по тем же правилам подтверждения, что и возврат.
  let approvedById: string | null = null;
  const refundCh = plan.refundKop > 0 ? prepayRefundChannels(order, state, plan.refundKop) : null;
  const refundSplit = refundCh?.split ?? null;
  if (plan.refundKop > 0) approvedById = plan.refundKop <= s.refundNoApprovalKop && s.refundNoApprovalKop > 0 ? null : await approver(actor, order.legalEntityId, outlet.id, input.approval, "возврат переплаты по заказу");
  const shift = await openShiftFor(outlet.id);
  const legs = await preparePayLegs({ outlet, cardKop: pay.cardKop, sbpKop: pay.sbpKop, paymentIds: input.paymentIds, offline: false, cardRrn: input.cardRrn, cardAuthCode: input.cardAuthCode });
  // Переплата возвращается у банка до записи чека возврата: отказ банка отменяет всю выдачу.
  const refundTxIds = refundCh
    ? await refundThroughProviders({ key: `${input.clientId}-refund`, outlet, shiftId: shift.id, userId: ctx.user.id, purpose: "REFUND", approvedById, sourceReceiptIds: prepayReceiptIds(order), cardKop: refundCh.ch.cardKop, sbpKop: refundCh.ch.sbpKop, legacyRrn: null })
    : [];
  const rl = receiptLinesFor(order);
  const wh = await outletWarehouse(outlet.id);
  const productIds = [...new Set(order.lines.map((l) => l.productId).filter((v): v is string => !!v))];
  const products = await db.product.findMany({ where: { id: { in: productIds } }, include: { category: true, stockItem: true } });
  const pm = new Map(products.map((p) => [p.id, p]));
  const now = new Date();
  const date = parseDateOnly(todayMsk(now));
  // Сырьё по техкарте списывается здесь, при окончательном расчёте, по фактическому количеству — не при предоплате.
  const plans = await planLines(db, rl.lines.map((l) => ({ productId: l.productId ?? null, qtyMilli: l.qtyMilli })), modesOf(products));
  // Способ оплаты для продаж: деньги по всему заказу — предоплата (за вычетом возвратов) плюс доплата.
  const cashAll = state.prepaidCashKop - (refundSplit?.cashKop ?? 0) + pay.cashKop;
  const cardAll = state.prepaidCardKop - (refundSplit?.cardKop ?? 0) + pay.cardKop;
  const sbpAll = Math.max(0, prepaidSbpOf(order.payments)) - (refundSplit?.sbpKop ?? 0) + pay.sbpKop;
  const method = paymentMethodOf({ cashKop: cashAll, cardKop: cardAll, sbpKop: sbpAll });

  let ids: string[];
  try {
    ids = await db.$transaction(async (tx) => {
      const number = await nextReceiptNumber(tx, shift.id);
      const receiptNo = `${shift.number}-${number}`;
      // Выручка признаётся здесь: продажа на полную сумму заказа.
      const sale = await tx.sale.create({
        data: {
          legalEntityId: outlet.legalEntityId, outletId: outlet.id, receiptNo, soldAt: now, totalKop: BigInt(total), discountKop: BigInt(rl.discountKop),
          paymentMethod: method, isReturn: false, source: "POS", createdById: ctx.user.id,
          lines: {
            create: rl.lines.map((l, i) => {
              const p = l.productId ? pm.get(l.productId) : undefined;
              return { productId: l.productId, name: l.name, category: p?.category?.name ?? null, qtyMilli: l.qtyMilli, amountKop: BigInt(l.amountKop), costKop: p ? lineCostKop(p, plans[i], l.qtyMilli) : null };
            }),
          },
        },
      });
      const rec = await tx.posReceipt.create({
        data: {
          clientId: input.clientId, legalEntityId: outlet.legalEntityId, outletId: outlet.id, shiftId: shift.id, number, type: "SALE", status: "PENDING", payKind: "SETTLEMENT",
          orderId: order.id, prepaidOffsetKop: BigInt(plan.offsetKop), cashierId: ctx.user.id, saleId: sale.id, soldAt: now,
          subtotalKop: BigInt(rl.subtotalKop), discountKop: BigInt(rl.discountKop), totalKop: BigInt(total),
          cashKop: BigInt(pay.cashKop), cardKop: BigInt(pay.cardKop), sbpKop: BigInt(pay.sbpKop), tenderedKop: BigInt(pay.tenderedKop), changeKop: BigInt(pay.changeKop),
          cardRrn: legs.rrn, cardAuthCode: legs.authCode, customerContact: contact, electronicOnly: input.electronicOnly && !!contact, fiscalMode: s.mode,
          lines: { create: rl.lines.map((l, i) => ({ productId: l.productId, name: l.name, isWeighted: l.isWeighted, unit: l.unit, qtyMilli: l.qtyMilli, priceKop: BigInt(l.priceKop), discountKop: BigInt(l.discountKop), amountKop: BigInt(l.amountKop), sort: i })) },
        },
      });
      await linkPayLegs(tx, legs, { outlet, receiptId: rec.id, shiftId: shift.id, userId: ctx.user.id, purpose: "SETTLEMENT" });
      // Списание готовой продукции со склада точки по фактическому количеству (остаток может уйти в минус — выдачу не блокируем).
      if (wh) {
        const issue = new Map<string, number>();
        for (const l of rl.lines) {
          const pr = l.productId ? pm.get(l.productId) : undefined;
          const st = pr && pr.writeOffMode !== "TECH_CARD" ? pr.stockItem : null;
          if (st && !st.isArchived) issue.set(st.id, (issue.get(st.id) ?? 0) + l.qtyMilli);
        }
        for (const [itemId, qtyMilli] of issue) {
          await createFefoMovements(tx, { legalEntityId: outlet.legalEntityId, warehouseId: wh.id, itemId, type: "ISSUE", date, reason: `Заказ №${order.number}, чек ${receiptNo}`, posReceiptId: rec.id, createdById: ctx.user.id }, qtyMilli);
        }
        await postConsumption(tx, { legalEntityId: outlet.legalEntityId, warehouseId: wh.id, date, receiptId: rec.id, receiptNo, userId: ctx.user.id, prefix: `Заказ №${order.number}`, names: rl.lines.map((l) => l.name), plans });
      }
      await tx.orderPayment.create({
        data: { orderId: order.id, kind: "SETTLEMENT", amountKop: BigInt(plan.dueKop), cashKop: BigInt(pay.cashKop), cardKop: BigInt(pay.cardKop), sbpKop: BigInt(pay.sbpKop), offsetKop: BigInt(plan.offsetKop), receiptId: rec.id, shiftId: shift.id, outletId: outlet.id, createdById: ctx.user.id },
      });
      const out = [rec.id];
      if (refundSplit) {
        const n2 = await nextReceiptNumber(tx, shift.id);
        const rlines = prepaymentReceiptLines(rl.lines, plan.refundKop, `Возврат переплаты по заказу №${order.number}`);
        const ref = await tx.posReceipt.create({
          data: {
            clientId: `${input.clientId}-refund`.slice(0, 64), legalEntityId: outlet.legalEntityId, outletId: outlet.id, shiftId: shift.id, number: n2, type: "REFUND", status: "PENDING", payKind: "PREPAY_REFUND",
            orderId: order.id, prepayMethod: "prepayment", cashierId: ctx.user.id, approvedById, soldAt: now, subtotalKop: BigInt(plan.refundKop), totalKop: BigInt(plan.refundKop),
            cashKop: BigInt(refundSplit.cashKop), cardKop: BigInt(refundSplit.cardKop), sbpKop: BigInt(refundSplit.sbpKop), tenderedKop: BigInt(refundSplit.cashKop), customerContact: contact, fiscalMode: s.mode,
            cancelReason: "Переплата: заказ собран на меньшую сумму",
            lines: { create: rlines.map((l, i) => ({ productId: l.productId, name: l.name, isWeighted: l.isWeighted, unit: l.unit, qtyMilli: l.qtyMilli, priceKop: BigInt(l.priceKop), discountKop: BigInt(0), amountKop: BigInt(l.amountKop), sort: i })) },
          },
        });
        await tx.orderPayment.create({
          data: { orderId: order.id, kind: "REFUND", amountKop: BigInt(plan.refundKop), cashKop: BigInt(refundSplit.cashKop), cardKop: BigInt(refundSplit.cardKop), sbpKop: BigInt(refundSplit.sbpKop), receiptId: ref.id, shiftId: shift.id, outletId: outlet.id, createdById: ctx.user.id },
        });
        await linkRefundTxs(tx, refundTxIds, ref.id, shift.id);
        out.push(ref.id);
      }
      await tx.order.update({ where: { id: order.id }, data: { status: "DONE", settledAt: now } });
      await creditOrderBonusesTx(tx, order.id);
      if (order.delivery && order.delivery.status !== "DELIVERED") await tx.delivery.update({ where: { orderId: order.id }, data: { status: "DELIVERED", deliveredAt: now } });
      await recomputeOrderPay(tx, order.id);
      return out;
    });
  } catch (e) {
    if (isUniqueError(e)) {
      const again = await db.posReceipt.findUnique({ where: { clientId: input.clientId }, include: RECEIPT_INCLUDE });
      if (again) return { receipts: [{ receipt: receiptDto(again), task: null }], order: await orderDtoById(orderId), duplicate: true };
    }
    throw e;
  }
  await syncOrderTelegramStatus(order.id);
  await audit(ctx, "order.settled", "order", order.id, {
    summary: `Заказ №${order.number}: расчёт ${total / 100} ₽, зачтено предоплаты ${plan.offsetKop / 100} ₽, принято ${plan.dueKop / 100} ₽${plan.refundKop ? `, возврат переплаты ${plan.refundKop / 100} ₽` : ""}`,
  });
  const receipts = await finalize(actor, ids);
  return { receipts, order: await orderDtoById(orderId), duplicate: false };
}

// ───────────────────────── Отмена заказа с возвратом предоплаты ─────────────────────────

export async function cancelOrderWithRefund(actor: PosActor, orderId: string, input: z.infer<typeof orderCancelRefundSchema>) {
  const ctx = actor.cashier;
  const dup = await db.posReceipt.findUnique({ where: { clientId: input.clientId }, include: RECEIPT_INCLUDE });
  const order = await loadFull(orderId);
  await assertOutlet(ctx, order.outletId, order.legalEntityId);
  if (dup) {
    await assertOutlet(ctx, dup.outletId, dup.legalEntityId);
    if (dup.orderId !== order.id || dup.cashierId !== ctx.user.id) throw conflict("Идентификатор чека уже используется");
    return { receipts: [{ receipt: receiptDto(dup), task: null }], order: await orderDtoById(orderId), duplicate: true };
  }
  ACTIVE_GUARD(order);
  const state = payOf(order);
  const cancelData = async (tx: Prisma.TransactionClient) => {
    await tx.order.update({ where: { id: order.id }, data: { status: "CANCELLED" } });
    if (order.delivery) await tx.delivery.update({ where: { orderId: order.id }, data: { status: "CANCELLED" } });
    await recomputeOrderPay(tx, order.id);
  };
  if (state.prepaidKop <= 0) {
    await db.$transaction(cancelData);
    await syncOrderTelegramStatus(order.id);
    await audit(ctx, "order.cancelled", "order", order.id, { summary: `Заказ №${order.number} отменён: ${input.reason}` });
    return { receipts: [], order: await orderDtoById(orderId), duplicate: false };
  }
  const outlet = await outletOf(ctx, input.outletId);
  checkOutlet(order, outlet.id);
  const s = await atolSettings();
  const refund = state.prepaidKop;
  const approvedById = refund <= s.refundNoApprovalKop && s.refundNoApprovalKop > 0 ? null : await approver(actor, order.legalEntityId, outlet.id, input.approval, "возврат предоплаты при отмене заказа");
  const shift = await openShiftFor(outlet.id);
  const { ch, split } = prepayRefundChannels(order, state, refund);
  const refundTxIds = await refundThroughProviders({ key: input.clientId, outlet, shiftId: shift.id, userId: ctx.user.id, purpose: "REFUND", approvedById, sourceReceiptIds: prepayReceiptIds(order), cardKop: ch.cardKop, sbpKop: ch.sbpKop, legacyRrn: null });
  const rl = receiptLinesFor(order);
  const lines = prepaymentReceiptLines(rl.lines, refund, `Возврат предоплаты по заказу №${order.number}`);
  let id: string;
  try {
    id = await db.$transaction(async (tx) => {
      const number = await nextReceiptNumber(tx, shift.id);
      const rec = await tx.posReceipt.create({
        data: {
          clientId: input.clientId, legalEntityId: outlet.legalEntityId, outletId: outlet.id, shiftId: shift.id, number, type: "REFUND", status: "PENDING", payKind: "PREPAY_REFUND",
          orderId: order.id, prepayMethod: "prepayment", cashierId: ctx.user.id, approvedById, soldAt: new Date(), subtotalKop: BigInt(refund), totalKop: BigInt(refund),
          cashKop: BigInt(split.cashKop), cardKop: BigInt(split.cardKop), sbpKop: BigInt(split.sbpKop), tenderedKop: BigInt(split.cashKop), fiscalMode: s.mode, cancelReason: input.reason,
          lines: { create: lines.map((l, i) => ({ productId: l.productId, name: l.name, isWeighted: l.isWeighted, unit: l.unit, qtyMilli: l.qtyMilli, priceKop: BigInt(l.priceKop), discountKop: BigInt(0), amountKop: BigInt(l.amountKop), sort: i })) },
        },
      });
      await tx.orderPayment.create({
        data: { orderId: order.id, kind: "REFUND", amountKop: BigInt(refund), cashKop: BigInt(split.cashKop), cardKop: BigInt(split.cardKop), sbpKop: BigInt(split.sbpKop), receiptId: rec.id, shiftId: shift.id, outletId: outlet.id, createdById: ctx.user.id },
      });
      await linkRefundTxs(tx, refundTxIds, rec.id, shift.id);
      await cancelData(tx);
      return rec.id;
    });
  } catch (e) {
    if (isUniqueError(e)) {
      const again = await db.posReceipt.findUnique({ where: { clientId: input.clientId }, include: RECEIPT_INCLUDE });
      if (again) return { receipts: [{ receipt: receiptDto(again), task: null }], order: await orderDtoById(orderId), duplicate: true };
    }
    throw e;
  }
  await syncOrderTelegramStatus(order.id);
  await audit(ctx, "order.cancelled", "order", order.id, { summary: `Заказ №${order.number} отменён, возврат предоплаты ${refund / 100} ₽: ${input.reason}` });
  const receipts = await finalize(actor, [id]);
  return { receipts, order: await orderDtoById(orderId), duplicate: false };
}
