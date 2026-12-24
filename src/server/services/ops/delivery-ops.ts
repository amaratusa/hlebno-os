import { creditOrderBonusesTx } from "../site-api";
import { syncOrderTelegramStatus } from "@/server/site/telegram-order-status";
import { randomUUID } from "node:crypto";
import { db } from "../../db";
import { audit } from "../../audit";
import { assertAnyPerm, assertPerm, can, type AuthCtx } from "../../auth/context";
import { assignedOutlet, assertOutlet } from "../../auth/outlet-scope";
import { AppError, badRequest, conflict, forbidden, notFound } from "../../errors";
import { serialize } from "../common";
import { safeFileName, MAX_UPLOAD_BYTES } from "../attachments";
import { readStoredFile, writeStoredFile } from "../media-storage";
import { assertUploadsAllowed, deliveryEmulatorEnabled } from "../../demo";
import { todayMsk, parseDateOnly } from "@/lib/dates";
import { newTrackingToken } from "@/lib/delivery/nav-link";
import { trackingPrivacy } from "@/lib/delivery/tracking-privacy";
import { distanceMeters, pickZoneForPoint } from "@/lib/delivery/geo";
import { EMPTY_PAY_SETTINGS, orderPayout, shiftPayout, type DeliveryPaySettingsInput } from "@/lib/delivery/pay";
import { AGGREGATOR_FLOW, COURIER_STATUSES, courierAllowedStatuses, fromAggregatorStatus, toAggregatorStatus, type AggregatorStatus } from "@/lib/delivery/status";
import { orderPayInclude, orderView } from "../order-pay";

const PHOTO_MIME = new Set(["image/jpeg", "image/png", "image/webp", "image/heic"]);

export function asPay(s: {
  shiftEnabled: boolean; shiftKop: bigint; perOrderEnabled: boolean; perOrderKop: bigint;
  perKmEnabled: boolean; perKmKop: bigint; tipsEnabled: boolean; bonusesEnabled: boolean;
} | null): DeliveryPaySettingsInput {
  if (!s) return { ...EMPTY_PAY_SETTINGS };
  return {
    shiftEnabled: s.shiftEnabled, shiftKop: Number(s.shiftKop),
    perOrderEnabled: s.perOrderEnabled, perOrderKop: Number(s.perOrderKop),
    perKmEnabled: s.perKmEnabled, perKmKop: Number(s.perKmKop),
    tipsEnabled: s.tipsEnabled, bonusesEnabled: s.bonusesEnabled,
  };
}

export async function ensureTrackingToken(orderId: string) {
  const o = await db.order.findUnique({ where: { id: orderId }, select: { trackingToken: true } });
  if (!o) return null;
  if (o.trackingToken) return o.trackingToken;
  const token = newTrackingToken();
  await db.order.update({ where: { id: orderId }, data: { trackingToken: token } });
  return token;
}

export async function resolveZone(opts: { zoneId?: string | null; outletId?: string | null; lat?: number | null; lng?: number | null }) {
  if (opts.zoneId) return db.deliveryZone.findUnique({ where: { id: opts.zoneId } });
  if (opts.lat == null || opts.lng == null) return null;
  const zones = await db.deliveryZone.findMany({
    where: { isActive: true, ...(opts.outletId ? { OR: [{ outletId: opts.outletId }, { outletId: null }] } : {}) },
    orderBy: { name: "asc" },
  });
  return pickZoneForPoint(opts.lat, opts.lng, zones);
}

async function loadDelivery(id: string) {
  const d = await db.delivery.findUnique({
    where: { id },
    include: {
      photos: { orderBy: { createdAt: "asc" }, select: { id: true, fileName: true, mimeType: true, sizeBytes: true, createdAt: true } },
      courier: { select: { id: true, name: true } },
      order: { include: { customer: { select: { id: true, name: true, phone: true } }, outlet: { select: { id: true, name: true, address: true, lat: true, lng: true, legalEntityId: true } }, zone: true, lines: true } },
    },
  });
  if (!d || d.order.deliverySimulation) throw notFound("Доставка не найдена");
  return d;
}

export async function fixedOutlet(ctx: AuthCtx) {
  const assigned = await assignedOutlet(ctx);
  const terminal = ctx.posSessionOutletId ?? ctx.terminal?.outletId ?? null;
  if (assigned && terminal && assigned.id !== terminal) throw forbidden("Доступна только назначенная точка");
  return assigned?.id ?? terminal;
}

export async function currentCourierShift(ctx: AuthCtx) {
  return db.courierShift.findFirst({
    where: { userId: ctx.user.id, endedAt: null, legalEntityId: { in: ctx.legalEntityIds } },
    include: { outlet: { select: { id: true, name: true, address: true, lat: true, lng: true, legalEntityId: true } } },
    orderBy: { startedAt: "desc" },
  });
}

async function assertCourierOrEditor(ctx: AuthCtx, d: { courierId: string | null; order: { legalEntityId: string; outletId: string | null } }) {
  await assertOutlet(ctx, d.order.outletId, d.order.legalEntityId);
  if (can(ctx, "delivery.edit")) return "edit" as const;
  assertPerm(ctx, "delivery.own");
  if (d.courierId !== ctx.user.id) throw forbidden("Это не ваша доставка");
  const shift = await currentCourierShift(ctx);
  if (!shift || shift.outletId !== d.order.outletId) throw forbidden("Доставка недоступна на текущей смене");
  return "own" as const;
}

export async function getCabinet(ctx: AuthCtx) {
  assertAnyPerm(ctx, "delivery.own", "delivery.view");
  const scoped = await fixedOutlet(ctx);
  const foundShift = await currentCourierShift(ctx);
  const shift = foundShift && (!scoped || foundShift.outletId === scoped) ? foundShift : null;
  const pay = shift ? asPay(await db.deliveryPaySettings.findUnique({ where: { outletId: shift.outletId } })) : { ...EMPTY_PAY_SETTINGS };
  const own = !can(ctx, "delivery.view");
  const active = own && !shift ? [] : await db.delivery.findMany({
    where: {
      carrier: "OWN",
      status: { in: ["ASSIGNED", "PICKED_UP", "IN_TRANSIT", "PROBLEM"] },
      order: { deliverySimulation: false, legalEntityId: { in: ctx.legalEntityIds }, ...((own && shift) || scoped ? { outletId: own ? shift!.outletId : scoped } : {}) },
      ...(own ? { courierId: ctx.user.id } : {}),
    },
    include: {
      courier: { select: { id: true, name: true } },
      order: { select: { id: true, number: true, address: true, addressLat: true, addressLng: true, dueAt: true, totalKop: true, paymentStatus: true, comment: true, trackingToken: true, customer: { select: { name: true, phone: true } }, outlet: { select: { id: true, name: true, lat: true, lng: true, address: true } }, lines: { select: { name: true, qtyMilli: true, amountKop: true } } } },
    },
    // Стабильный порядок: при равном (или пустом) времени Postgres отдаёт строки в произвольном порядке,
    // и после смены статуса карточки в кабинете курьера менялись местами (QA11-BUG-7).
    orderBy: [{ scheduledAt: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }, { id: "asc" }],
  });
  const available = shift && own ? await listAvailable(ctx, shift.outletId) : [];
  return {
    shift: shift ? serialize(shift) : null,
    pay,
    available,
    active: serialize(own ? active.map((x) => ({ ...x, allowedStatuses: courierAllowedStatuses(x.status, !!x.pickedUpAt) })) : active),
    isCourierView: own,
  };
}

export async function listAvailable(ctx: AuthCtx, outletId?: string | null) {
  assertAnyPerm(ctx, "delivery.own", "delivery.edit", "delivery.view");
  const own = !can(ctx, "delivery.view") && !can(ctx, "delivery.edit");
  const fixed = await fixedOutlet(ctx);
  const shift = own ? await currentCourierShift(ctx) : null;
  if (own && !shift) return [];
  const allowedOutlet = shift?.outletId ?? fixed;
  if ((fixed && allowedOutlet !== fixed) || (allowedOutlet && outletId && outletId !== allowedOutlet)) throw forbidden("Доступна только назначенная точка");
  const filteredOutlet = allowedOutlet ?? outletId;
  const rows = await db.delivery.findMany({
    where: {
      carrier: "OWN",
      courierId: null,
      status: "PLANNED",
      order: {
        legalEntityId: { in: ctx.legalEntityIds },
        isDelivery: true, deliverySimulation: false,
        status: "READY",
        ...(filteredOutlet ? { outletId: filteredOutlet } : {}),
      },
    },
    include: {
      order: { select: { id: true, number: true, dueAt: true, totalKop: true, paymentStatus: true, zone: { select: { name: true } }, outlet: { select: { id: true, name: true, lat: true, lng: true } }, ...(own ? {} : { address: true, addressLat: true, addressLng: true, comment: true, customer: { select: { name: true, phone: true } }, lines: { select: { name: true, qtyMilli: true, amountKop: true } } }) } },
    },
    orderBy: [{ scheduledAt: "asc" }, { createdAt: "asc" }],
    take: 100,
  });
  return serialize(rows);
}

export async function openShift(ctx: AuthCtx, outletId: string) {
  assertAnyPerm(ctx, "delivery.own", "delivery.edit");
  const outlet = await db.outlet.findUnique({ where: { id: outletId } });
  if (!outlet) throw notFound("Точка не найдена");
  await assertOutlet(ctx, outlet.id, outlet.legalEntityId);
  const worker = await db.employee.findUnique({ where: { userId: ctx.user.id }, select: { outletId: true, status: true } });
  if (!can(ctx, "delivery.edit") && worker && (worker.status !== "ACTIVE" || (worker.outletId && worker.outletId !== outlet.id))) throw forbidden("Смену можно открыть только на назначенной точке");
  const existing = await db.courierShift.findFirst({ where: { userId: ctx.user.id, endedAt: null } });
  if (existing) throw conflict("Смена уже открыта");
  const row = await db.courierShift.create({ data: { userId: ctx.user.id, outletId, legalEntityId: outlet.legalEntityId } });
  await audit(ctx, "courier.shift.open", "courierShift", row.id, { summary: `Смена курьера на точке «${outlet.name}»` });
  return serialize(row);
}

export async function closeShift(ctx: AuthCtx) {
  assertAnyPerm(ctx, "delivery.own", "delivery.edit");
  const shift = await db.courierShift.findFirst({ where: { userId: ctx.user.id, endedAt: null }, include: { outlet: true } });
  if (!shift) throw conflict("Открытой смены нет");
  await assertOutlet(ctx, shift.outletId, shift.legalEntityId);
  const open = await db.delivery.count({
    where: { courierId: ctx.user.id, status: { in: ["ASSIGNED", "PICKED_UP", "IN_TRANSIT", "PROBLEM"] } },
  });
  if (open) throw conflict("Сначала завершите или передайте активные доставки");
  const upd = await db.courierShift.update({ where: { id: shift.id }, data: { endedAt: new Date() } });
  await accrueShiftPay(shift);
  await audit(ctx, "courier.shift.close", "courierShift", shift.id, { summary: "Смена курьера закрыта" });
  return serialize(upd);
}

export async function claimDelivery(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "delivery.own");
  const shift = await currentCourierShift(ctx);
  if (!shift) throw conflict("Откройте смену, чтобы взять заказ");
  const d = await loadDelivery(id);
  await assertOutlet(ctx, d.order.outletId, d.order.legalEntityId);
  if (d.carrier !== "OWN") throw conflict("Этот заказ везёт курьер агрегатора");
  if (d.order.status !== "READY") throw conflict("Заказ ещё не готов к выдаче курьеру");
  if (d.order.outletId !== shift.outletId) throw forbidden("Заказ другой точки");
  const upd = await db.delivery.updateMany({
    where: { id, courierId: null, status: "PLANNED", carrier: "OWN", order: { outletId: shift.outletId, legalEntityId: shift.legalEntityId, status: "READY", deliverySimulation: false } },
    data: { courierId: ctx.user.id, status: "ASSIGNED" },
  });
  if (!upd.count) throw conflict("Заказ уже взял другой курьер");
  await audit(ctx, "delivery.claimed", "delivery", id, { summary: `Курьер взял заказ №${d.order.number}` });
  return serialize(await loadDelivery(id));
}

function deliveryDistance(order: { addressLat: number | null; addressLng: number | null; outlet: { lat: number | null; lng: number | null } | null }) {
  const values = [order.outlet?.lat, order.outlet?.lng, order.addressLat, order.addressLng];
  if (!values.every((v) => typeof v === "number" && Number.isFinite(v))) return null;
  const [lat, lng, addressLat, addressLng] = values as number[];
  if (Math.abs(lat) > 90 || Math.abs(addressLat) > 90 || Math.abs(lng) > 180 || Math.abs(addressLng) > 180) return null;
  return Math.round(distanceMeters({ lat, lng }, { lat: addressLat, lng: addressLng }));
}

/** Клиент передаёт статус, который видел на карточке; если доставка уже в другом статусе — 409, ничего не меняем. */
export function assertExpectedDeliveryStatus(d: { id: string; status: string }, expected?: string | null) {
  if (expected && d.status !== expected) {
    throw new AppError(409, "Статус доставки уже изменился — обновите кабинет", "delivery_status_changed", { deliveryId: d.id, currentStatus: d.status, expectedStatus: expected });
  }
}

/**
 * Наложенный платёж: «Доставлено» только после подтверждения приёма полной суммы (QA11-BUG-6).
 * Действует на все пути в DELIVERED (курьер, руководитель, смена статуса заказа) для доставки своим курьером:
 * по заказу агрегатора наличные принимает агрегатор.
 */
export function assertCashCollected(d: { cashToCollectKop: bigint; cashCollectedKop: bigint | null; cashCollectedAt: Date | null }) {
  const due = Number(d.cashToCollectKop);
  if (due <= 0) return;
  const collected = d.cashCollectedAt && d.cashCollectedKop != null ? Number(d.cashCollectedKop) : null;
  const details = { cashToCollectKop: due, cashCollectedKop: collected };
  if (collected == null) throw new AppError(409, "Сначала подтвердите приём наложенного платежа", "cash_not_collected", details);
  if (collected < due) throw new AppError(409, "Принято меньше суммы наложенного платежа — отметьте проблему", "cash_short", details);
}

export async function applyCourierStatus(ctx: AuthCtx, id: string, input: { status: string; comment?: string | null; problemReason?: string | null; expectedStatus?: string | null }) {
  const d = await loadDelivery(id);
  const role = await assertCourierOrEditor(ctx, d);
  assertExpectedDeliveryStatus(d, input.expectedStatus);
  if (d.carrier === "AGGREGATOR" && role === "own") throw forbidden("Заказ везёт курьер агрегатора");
  if (role === "own" && !COURIER_STATUSES.includes(input.status as never)) throw forbidden("Курьер может отметить только забор, путь, доставку, проблему или неудачу");
  if (role === "own") {
    const allowed = courierAllowedStatuses(d.status, !!d.pickedUpAt);
    if (!allowed.includes(input.status)) {
      throw new AppError(409, `Нельзя перевести доставку из «${d.status}» в «${input.status}»: действия идут по порядку`, "delivery_invalid_transition", { deliveryId: id, from: d.status, to: input.status, allowed });
    }
  }
  if (input.status === "PROBLEM" && !input.problemReason && !d.order.problemReason) throw badRequest("Укажите, что случилось");
  if (input.status === "DELIVERED" && d.carrier === "OWN") assertCashCollected(d);
  const data: Record<string, unknown> = { status: input.status, comment: input.comment ?? d.comment };
  if (input.status === "PICKED_UP") data.pickedUpAt = d.pickedUpAt ?? new Date();
  if (input.status === "DELIVERED") data.deliveredAt = new Date();
  if (input.status === "PROBLEM") {
    await db.order.update({ where: { id: d.orderId }, data: { problemReason: input.problemReason ?? d.order.problemReason } });
  }
  if (input.status === "IN_TRANSIT" || input.status === "DELIVERED") data.distanceMeters = deliveryDistance(d.order);
  // Меняем только если статус всё ещё тот, что мы проверили: два быстрых тапа не проскочат мимо проверок.
  const claimed = await db.delivery.updateMany({ where: { id, status: d.status }, data });
  if (!claimed.count) {
    const now = await db.delivery.findUnique({ where: { id }, select: { status: true } });
    throw new AppError(409, "Статус доставки уже изменился — обновите кабинет", "delivery_status_changed", { deliveryId: id, currentStatus: now?.status ?? null, expectedStatus: d.status });
  }
  const upd = await db.delivery.findUniqueOrThrow({ where: { id } });
  if (input.status === "PICKED_UP" || input.status === "IN_TRANSIT") {
    if (["READY", "CONFIRMED", "IN_PRODUCTION"].includes(d.order.status)) await db.order.update({ where: { id: d.orderId }, data: { status: "DELIVERING" } });
  }
  if (input.status === "DELIVERED" && d.order.status !== "CANCELLED" && !(Number(d.order.prepaidKop) > 0 && !d.order.settledAt)) {
    await db.$transaction(async (tx) => {
      await tx.order.update({ where: { id: d.orderId }, data: { status: "DONE" } });
      await creditOrderBonusesTx(tx, d.orderId);
    });
  }
  if (input.status === "DELIVERED") await accrueDeliveryPay(id);
  if (["PICKED_UP", "IN_TRANSIT", "DELIVERED"].includes(input.status)) await syncOrderTelegramStatus(d.orderId);
  await audit(ctx, "delivery.updated", "delivery", id, { summary: `Заказ №${d.order.number}: ${d.status} → ${upd.status}` });
  return serialize(await loadDelivery(id));
}

export async function pingLocation(ctx: AuthCtx, input: { lat: number; lng: number; deliveryId: string }) {
  assertPerm(ctx, "delivery.own");
  if (!Number.isFinite(input.lat) || !Number.isFinite(input.lng)) throw badRequest("Некорректные координаты");
  const d = await loadDelivery(input.deliveryId);
  if (await assertCourierOrEditor(ctx, d) !== "own" || d.courierId !== ctx.user.id) throw forbidden("Это не ваша доставка");
  if (d.carrier !== "OWN") throw forbidden("Координаты своего курьера для заказа агрегатора не передаются");
  const upd = await db.delivery.update({
    where: { id: d.id },
    data: { lastLat: input.lat, lastLng: input.lng, lastLocatedAt: new Date() },
  });
  return serialize({ id: upd.id, lastLat: upd.lastLat, lastLng: upd.lastLng, lastLocatedAt: upd.lastLocatedAt });
}

export async function collectCash(ctx: AuthCtx, id: string, collectedKop: number) {
  const d = await loadDelivery(id);
  await assertCourierOrEditor(ctx, d);
  if (d.carrier !== "OWN") throw conflict("Наложенный платёж по заказу агрегатора принимает агрегатор");
  if (collectedKop < 0) throw badRequest("Сумма не может быть отрицательной");
  const upd = await db.delivery.update({
    where: { id },
    data: { cashCollectedKop: BigInt(Math.round(collectedKop)), cashCollectedAt: new Date() },
  });
  // В журнале видно, кто подтвердил приём: курьер или руководитель (он принимает деньги у курьера).
  const byCourier = d.courierId === ctx.user.id;
  await audit(ctx, "delivery.cash", "delivery", id, {
    summary: `Наложенный платёж по заказу №${d.order.number}: принято ${collectedKop / 100} ₽ из ${Number(d.cashToCollectKop) / 100} ₽, подтвердил ${ctx.user.name}${byCourier ? " (курьер)" : ""}`,
    after: { collectedKop: Math.round(collectedKop), toCollectKop: Number(d.cashToCollectKop), confirmedById: ctx.user.id, confirmedByName: ctx.user.name, confirmedByRole: ctx.user.role, byCourier },
  });
  return serialize(upd);
}

export async function setTip(ctx: AuthCtx, id: string, input: { tipKop: number; confirmed: boolean }) {
  assertPerm(ctx, "delivery.edit");
  if (!input.confirmed || !Number.isSafeInteger(input.tipKop) || input.tipKop < 1) throw badRequest("Подтвердите уже полученные чаевые");
  const d = await loadDelivery(id);
  await assertOutlet(ctx, d.order.outletId, d.order.legalEntityId);
  if (!d.courierId || d.status !== "DELIVERED" || d.carrier !== "OWN") throw conflict("Подтвердить чаевые можно после доставки своим курьером");
  const pay = d.order.outletId ? asPay(await db.deliveryPaySettings.findUnique({ where: { outletId: d.order.outletId } })) : { ...EMPTY_PAY_SETTINGS };
  if (!pay.tipsEnabled) throw conflict("Чаевые на этой точке выключены");
  const now = new Date();
  const updated = await db.$transaction(async (tx) => {
    const claim = await tx.delivery.updateMany({
      where: { id, status: "DELIVERED", courierId: d.courierId, tipConfirmedAt: null },
      data: { tipKop: BigInt(input.tipKop), tipAt: now, tipConfirmedAt: now, tipConfirmedById: ctx.user.id },
    });
    if (!claim.count) throw conflict("Чаевые уже подтверждены или доставка изменилась");
    await upsertEarning({
      key: `delivery-tip:${id}`, legalEntityId: d.order.legalEntityId, outletId: d.order.outletId, userId: d.courierId!,
      amountKop: input.tipKop, title: `Чаевые за заказ №${d.order.number}`, kind: "TIP", sourceId: id,
    }, tx);
    return tx.delivery.findUniqueOrThrow({ where: { id } });
  });
  await audit(ctx, "delivery.tip.confirmed", "delivery", id, { summary: `Чаевые подтверждены по заказу №${d.order.number}` });
  return serialize(updated);
}

export async function addPhoto(ctx: AuthCtx, id: string, file: File) {
  const d = await loadDelivery(id);
  await assertCourierOrEditor(ctx, d);
  if (d.carrier !== "OWN") throw conflict("Фотоотчёт нужен только для своей доставки");
  if (!PHOTO_MIME.has(file.type)) throw badRequest("Нужна фотография (JPEG, PNG, WebP или HEIC)");
  if (file.size > MAX_UPLOAD_BYTES) throw badRequest("Файл больше 15 МБ");
  assertUploadsAllowed();
  const key = await writeStoredFile("delivery", new Uint8Array(await file.arrayBuffer()), file.type);
  const row = await db.deliveryPhoto.create({
    data: { deliveryId: id, fileName: safeFileName(file.name), mimeType: file.type, sizeBytes: file.size, storageKey: key, createdById: ctx.user.id },
  });
  await audit(ctx, "delivery.photo", "delivery", id, { summary: `Фото к заказу №${d.order.number}` });
  return serialize(row);
}

export async function readPhoto(ctx: AuthCtx, photoId: string) {
  assertAnyPerm(ctx, "delivery.own", "delivery.view", "orders.view");
  const p = await db.deliveryPhoto.findUnique({ where: { id: photoId }, include: { delivery: { include: { order: true } } } });
  if (!p || p.delivery.order.deliverySimulation) throw notFound("Фото не найдено");
  await assertOutlet(ctx, p.delivery.order.outletId, p.delivery.order.legalEntityId);
  if (!can(ctx, "delivery.view") && !can(ctx, "orders.view")) await assertCourierOrEditor(ctx, p.delivery);
  const buf = await readStoredFile(p.storageKey);
  if (!buf) throw notFound("Файл отсутствует в хранилище");
  return { buf, mimeType: p.mimeType, fileName: p.fileName };
}

export async function getPaySettings(ctx: AuthCtx, outletId: string) {
  assertAnyPerm(ctx, "earnings.manage", "delivery.edit", "earnings.own");
  const outlet = await db.outlet.findUnique({ where: { id: outletId } });
  if (!outlet) throw notFound("Точка не найдена");
  await assertOutlet(ctx, outlet.id, outlet.legalEntityId);
  if (!can(ctx, "earnings.manage") && !can(ctx, "delivery.edit")) {
    assertPerm(ctx, "delivery.own");
    if ((await currentCourierShift(ctx))?.outletId !== outlet.id) throw forbidden("Доступна только точка открытой смены");
  }
  const row = await db.deliveryPaySettings.findUnique({ where: { outletId } });
  return { outlet: { id: outlet.id, name: outlet.name }, settings: row ? serialize(row) : { ...EMPTY_PAY_SETTINGS, outletId, legalEntityId: outlet.legalEntityId } };
}

export async function savePaySettings(ctx: AuthCtx, outletId: string, input: DeliveryPaySettingsInput) {
  assertAnyPerm(ctx, "earnings.manage", "delivery.edit");
  const outlet = await db.outlet.findUnique({ where: { id: outletId } });
  if (!outlet) throw notFound("Точка не найдена");
  await assertOutlet(ctx, outlet.id, outlet.legalEntityId);
  const data = {
    legalEntityId: outlet.legalEntityId,
    shiftEnabled: input.shiftEnabled, shiftKop: BigInt(Math.max(0, Math.round(input.shiftKop))),
    perOrderEnabled: input.perOrderEnabled, perOrderKop: BigInt(Math.max(0, Math.round(input.perOrderKop))),
    perKmEnabled: input.perKmEnabled, perKmKop: BigInt(Math.max(0, Math.round(input.perKmKop))),
    tipsEnabled: input.tipsEnabled, bonusesEnabled: input.bonusesEnabled,
    updatedById: ctx.user.id,
  };
  const row = await db.deliveryPaySettings.upsert({ where: { outletId }, create: { outletId, ...data }, update: data });
  await audit(ctx, "delivery.pay", "deliveryPaySettings", row.id, { summary: `Схема оплаты курьеров: ${outlet.name}` });
  return serialize(row);
}

async function upsertEarning(row: { key: string; legalEntityId: string; outletId: string | null; userId: string; amountKop: number; title: string; kind: "TIP" | "DELIVERY_SHIFT" | "DELIVERY_ORDER" | "DELIVERY_KM"; sourceId: string }, tx: Pick<typeof db, "earningEntry"> = db) {
  if (row.amountKop <= 0) return;
  const month = todayMsk().slice(0, 7);
  const date = parseDateOnly(todayMsk());
  await tx.earningEntry.upsert({
    where: { key: row.key },
    create: {
      key: row.key, legalEntityId: row.legalEntityId, outletId: row.outletId, userId: row.userId,
      month, date, kind: row.kind, amountKop: BigInt(row.amountKop), title: row.title, status: "CONFIRMED",
      sourceType: row.kind, sourceId: row.sourceId,
    },
    update: { amountKop: BigInt(row.amountKop), title: row.title },
  });
}

export async function accrueDeliveryPay(deliveryId: string) {
  const d = await db.delivery.findUnique({
    where: { id: deliveryId },
    include: { order: { select: { number: true, legalEntityId: true, outletId: true, addressLat: true, addressLng: true, deliverySimulation: true, outlet: { select: { lat: true, lng: true } } } } },
  });
  if (!d?.courierId || d.order.deliverySimulation || d.status !== "DELIVERED" || d.carrier !== "OWN") return;
  const pay = d.order.outletId ? asPay(await db.deliveryPaySettings.findUnique({ where: { outletId: d.order.outletId } })) : { ...EMPTY_PAY_SETTINGS };
  const trustedDistance = deliveryDistance(d.order);
  const parts = orderPayout(pay, { distanceMeters: trustedDistance, tipKop: d.tipConfirmedAt ? Number(d.tipKop) : 0 });
  if (trustedDistance !== d.distanceMeters) await db.delivery.update({ where: { id: d.id }, data: { distanceMeters: trustedDistance } });
  const base = { legalEntityId: d.order.legalEntityId, outletId: d.order.outletId, userId: d.courierId, sourceId: d.id };
  await upsertEarning({ ...base, key: `delivery-order:${d.id}`, kind: "DELIVERY_ORDER", amountKop: parts.orderKop, title: `За доставку заказа №${d.order.number}` });
  await upsertEarning({ ...base, key: `delivery-km:${d.id}`, kind: "DELIVERY_KM", amountKop: parts.kmKop, title: `Расчётное расстояние заказа №${d.order.number}` });
  await upsertEarning({ ...base, key: `delivery-tip:${d.id}`, kind: "TIP", amountKop: parts.tipKop, title: `Чаевые за заказ №${d.order.number}` });
}

async function accrueShiftPay(shift: { id: string; userId: string; outletId: string; legalEntityId: string; endedAt: Date | null }) {
  const pay = asPay(await db.deliveryPaySettings.findUnique({ where: { outletId: shift.outletId } }));
  const amount = shiftPayout(pay);
  await upsertEarning({
    key: `delivery-shift:${shift.id}`, legalEntityId: shift.legalEntityId, outletId: shift.outletId, userId: shift.userId,
    kind: "DELIVERY_SHIFT", amountKop: amount, title: "Ставка за смену курьера", sourceId: shift.id,
  });
}

const GUEST_PUBLIC = {
  NEW: "Принят, скоро подтвердим",
  CONFIRMED: "Подтверждён, передаём на сборку",
  IN_PRODUCTION: "Собираем заказ",
  READY: "Собран, ждёт курьера",
  DELIVERING: "Курьер в пути",
  DONE: "Доставлен",
  CANCELLED: "Отменён",
} as const;

export async function guestTrack(token: string) {
  const o = await db.order.findUnique({
    where: { trackingToken: token },
    include: {
      delivery: { select: { status: true, carrier: true, lastLat: true, lastLng: true, lastLocatedAt: true, deliveredAt: true, scheduledAt: true, tipKop: true } },
      outlet: { select: { name: true, address: true, lat: true, lng: true } },
      lines: { select: { name: true, qtyMilli: true, amountKop: true } },
    },
  });
  if (!o || (o.deliverySimulation && !deliveryEmulatorEnabled())) throw notFound("Заказ не найден");
  const now = Date.now();
  const privacy = trackingPrivacy(o, now);
  if (!privacy.active) throw notFound("Заказ не найден");
  const own = o.delivery?.carrier === "OWN";
  const age = o.delivery?.lastLocatedAt ? now - o.delivery.lastLocatedAt.getTime() : Infinity;
  const fresh = age >= 0 && age < 5 * 60_000;
  return {
    number: o.number,
    status: o.status,
    statusLabel: GUEST_PUBLIC[o.status as keyof typeof GUEST_PUBLIC] ?? o.status,
    paymentStatus: privacy.closed ? null : o.paymentStatus,
    isDelivery: o.isDelivery,
    carrier: o.delivery?.carrier ?? null,
    aggregator: o.delivery?.carrier === "AGGREGATOR",
    aggregatorName: o.source === "YANDEX_EDA" ? "Яндекс Еда" : o.source === "KUPER" ? "Купер" : null,
    address: privacy.closed ? null : o.address,
    addressLat: privacy.closed ? null : o.addressLat,
    addressLng: privacy.closed ? null : o.addressLng,
    outlet: privacy.closed ? null : o.outlet,
    dueAt: privacy.closed ? null : o.dueAt,
    totalKop: privacy.closed ? null : Number(o.totalKop),
    lines: privacy.closed ? [] : o.lines.map((l) => ({ name: l.name, qtyMilli: l.qtyMilli, amountKop: Number(l.amountKop) })),
    demoMap: true,
    courier: own && o.delivery && !privacy.closed
      ? {
          lat: fresh ? o.delivery.lastLat : null,
          lng: fresh ? o.delivery.lastLng : null,
          at: fresh ? o.delivery.lastLocatedAt : null,
          stale: !fresh && !!(o.delivery.lastLat && o.delivery.lastLng),
          note: "Точка курьера обновляется, только когда приложение открыто на экране.",
        }
      : null,
    deliveredAt: o.delivery?.deliveredAt ?? null,
  };
}

export function guestTip(): never {
  throw conflict("Онлайн-чаевые ещё не подключены. Оплата не проводилась.");
}

export async function guestRate(token: string, score: number) {
  if (!Number.isInteger(score) || score < 1 || score > 5) throw badRequest("Оценка от 1 до 5");
  const o = await db.order.findUnique({ where: { trackingToken: token }, include: { delivery: true } });
  if (!o?.delivery || (o.deliverySimulation && !deliveryEmulatorEnabled()) || !trackingPrivacy(o).active) throw notFound("Заказ не найден");
  if (o.status !== "DONE" || o.delivery.status !== "DELIVERED") throw conflict("Оценка доступна после завершения доставки");
  if (o.delivery.carrier !== "OWN") throw conflict("Оценку курьера агрегатора оставляют в его приложении");
  await db.delivery.update({ where: { id: o.delivery.id }, data: { ratingScore: score, ratingAt: new Date() } });
  return guestTrack(token);
}

const DEMO_ADDR = { address: "Санкт-Петербург, Невский проспект, 1 (демо)", lat: 59.936, lng: 30.314 };

export async function emulatorCreate(ctx: AuthCtx, input: {
  source: "YANDEX_EDA" | "KUPER";
  carrier: "OWN" | "AGGREGATOR";
  outletId: string;
  lines: { name: string; qtyMilli: number; priceKop: number }[];
}) {
  assertPerm(ctx, "delivery.edit");
  if (!deliveryEmulatorEnabled()) throw forbidden("Эмулятор доставки недоступен в этом окружении");
  const outlet = await db.outlet.findUnique({ where: { id: input.outletId } });
  if (!outlet) throw notFound("Точка не найдена");
  await assertOutlet(ctx, outlet.id, outlet.legalEntityId);
  if (!input.lines.length) throw badRequest("Добавьте позиции");
  const ext = `emu-${input.source.toLowerCase()}-${randomUUID().slice(0, 8)}`;
  const lines = input.lines.map((l) => ({ name: l.name, qtyMilli: l.qtyMilli, priceKop: BigInt(l.priceKop), amountKop: BigInt(Math.round((l.qtyMilli * l.priceKop) / 1000)) }));
  const total = lines.reduce((s, l) => s + Number(l.amountKop), 0);
  const zone = await resolveZone({ outletId: outlet.id, lat: DEMO_ADDR.lat, lng: DEMO_ADDR.lng });
  const o = await db.order.create({
    data: {
      legalEntityId: outlet.legalEntityId,
      outletId: outlet.id,
      source: input.source,
      status: "NEW",
      paymentStatus: "UNPAID",
      isDelivery: true, deliverySimulation: true,
      address: DEMO_ADDR.address,
      addressLat: DEMO_ADDR.lat,
      addressLng: DEMO_ADDR.lng,
      zoneId: zone?.id ?? null,
      deliveryFeeKop: 0,
      totalKop: BigInt(total),
      externalId: ext,
      comment: "Эмулятор агрегатора. Это не живой заказ Яндекс Еды или Купера.",
      trackingToken: newTrackingToken(),
      createdById: ctx.user.id,
      lines: { create: lines },
      delivery: { create: { carrier: input.carrier, status: "PLANNED", cashToCollectKop: 0 } },
    },
    include: { delivery: true, lines: true },
  });
  await audit(ctx, "delivery.emulator.create", "order", o.id, { summary: `Эмулятор ${input.source}: заказ №${o.number}` });
  return { ...serialize(o), emulator: true, message: "Тестовый заказ эмулятора. Живого подключения к агрегатору нет." };
}

export async function emulatorAdvance(ctx: AuthCtx, orderId: string, status: AggregatorStatus) {
  assertPerm(ctx, "delivery.edit");
  if (!deliveryEmulatorEnabled()) throw forbidden("Эмулятор доставки недоступен в этом окружении");
  const o = await db.order.findUnique({ where: { id: orderId }, include: { delivery: true } });
  if (!o || !o.deliverySimulation) throw notFound("Тестовый заказ не найден");
  await assertOutlet(ctx, o.outletId, o.legalEntityId);
  if (o.source !== "YANDEX_EDA" && o.source !== "KUPER") throw conflict("Это не заказ эмулятора агрегатора");
  const current = toAggregatorStatus(o.status, o.delivery?.status ?? null);
  if (!AGGREGATOR_FLOW[current].includes(status)) throw conflict(`Нельзя перевести статус агрегатора из «${current}» в «${status}»: только соседний шаг`);
  const next = fromAggregatorStatus(status);
  await db.$transaction(async (tx) => {
    await tx.order.update({ where: { id: o.id }, data: { status: next.order as never, ...(status === "CANCELLED" ? { cancelReason: o.cancelReason ?? "Отмена из эмулятора агрегатора" } : {}) } });
    if (next.order === "DONE") await creditOrderBonusesTx(tx, o.id);
  });
  if (o.delivery && next.delivery) {
    await db.delivery.update({
      where: { id: o.delivery.id },
      data: { status: next.delivery as never, ...(status === "DELIVERED" ? { deliveredAt: new Date() } : {}), ...(status === "TAKEN_BY_COURIER" ? { pickedUpAt: new Date() } : {}) },
    });
  }
  await audit(ctx, "delivery.emulator.advance", "order", o.id, { summary: `Эмулятор: ${current} → ${status}` });
  const fresh = await db.order.findUniqueOrThrow({ where: { id: o.id }, include: { delivery: true, lines: true } });
  return { ...serialize(fresh), aggregatorStatus: status, emulator: true };
}

export async function kitchenInbox(ctx: AuthCtx) {
  assertPerm(ctx, "orders.view");
  const scoped = await fixedOutlet(ctx);
  const rows = await db.order.findMany({
    where: { deliverySimulation: false, legalEntityId: { in: ctx.legalEntityIds }, ...(scoped ? { outletId: scoped } : {}), status: { in: ["NEW", "CONFIRMED", "IN_PRODUCTION", "READY", "DELIVERING"] } },
    include: {
      outlet: { select: { id: true, name: true } },
      customer: { select: { id: true, name: true, phone: true } },
      zone: { select: { id: true, name: true } },
      lines: true,
      delivery: { include: { courier: { select: { id: true, name: true } } } },
      ...orderPayInclude,
    },
    orderBy: [{ createdAt: "asc" }],
    take: 500,
  });
  return rows.map(orderView);
}
