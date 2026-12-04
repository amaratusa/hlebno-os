import { assertOutlet } from "../auth/outlet-scope";
import type { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "../db";
import { audit } from "../audit";
import { assertFreshFactor } from "../auth/privileged-policy";
import { assertEntity, assertPerm, type AuthCtx } from "../auth/context";
import { badRequest, conflict, forbidden, notFound } from "../errors";
import { isDemo } from "../demo";
import { encryptSecrets, type SecretMap } from "../payments/secrets";
import { NotConnectedError } from "../payments/types";
import { PROVIDER_BY_ID, PROVIDERS, effectiveChannel } from "@/lib/pos/payments";
import type { payEmulateSchema, payManualSchema, payReverseSchema, payStartSchema, paymentSettingsSchema, paymentTestSchema } from "@/lib/schemas-pos";
import { approver, openShiftFor, outletOf, type PosActor } from "./pos";
import { adapterFor, applyState, channelsOf, loadOutletPay, refreshPayment, snapshotOf, viewOf } from "./payment-core";
import { refundOne } from "./payment-legs";

// ───────────────────────── Настройки точки ─────────────────────────

const DEMO_ALLOWED = new Set(["manual", "emulator", "none"]);

async function settingsOutlet(ctx: AuthCtx, outletId: string) {
  assertPerm(ctx, "integrations.manage");
  const o = await db.outlet.findUnique({ where: { id: outletId } });
  if (!o) throw notFound("Точка не найдена");
  assertEntity(ctx, o.legalEntityId);
  return o;
}

/** Настройки для экрана: несекретные значения как есть, секреты только как «задан / не задан». */
export async function getPaymentSettings(ctx: AuthCtx, outletId: string) {
  const o = await settingsOutlet(ctx, outletId);
  const p = await loadOutletPay(o.id);
  const eff = channelsOf(p);
  const providers: Record<string, { config: Record<string, string>; secrets: Record<string, boolean> }> = {};
  for (const info of PROVIDERS) {
    providers[info.id] = {
      config: Object.fromEntries(info.fields.filter((f) => !f.secret).map((f) => [f.key, p.config[info.id]?.[f.key] ?? ""])),
      secrets: Object.fromEntries(info.fields.filter((f) => f.secret).map((f) => [f.key, !!p.secrets[info.id]?.[f.key]])),
    };
  }
  return {
    outletId: o.id, outletName: o.name, demo: isDemo(), saved: !!p.row,
    cardProvider: p.cardProvider, sbpProvider: p.sbpProvider, allowManualCard: p.allowManualCard, cardTimeoutSec: p.cardTimeoutSec, sbpTimeoutSec: p.sbpTimeoutSec,
    providers,
    effective: { card: eff.card, sbp: eff.sbp },
    lastTest: p.row?.lastTestAt ? { at: p.row.lastTestAt.toISOString(), ok: !!p.row.lastTestOk, message: p.row.lastTestMessage } : null,
  };
}

export async function updatePaymentSettings(ctx: AuthCtx, input: z.infer<typeof paymentSettingsSchema>) {
  const o = await settingsOutlet(ctx, input.outletId);
  assertFreshFactor(ctx);
  const card = PROVIDER_BY_ID.get(input.cardProvider);
  if (!card || !card.channels.includes("CARD")) throw badRequest("Для карты выберите провайдера из списка");
  const sbp = input.sbpProvider === "none" ? null : PROVIDER_BY_ID.get(input.sbpProvider);
  if (input.sbpProvider !== "none" && (!sbp || !sbp.channels.includes("SBP"))) throw badRequest("Для СБП выберите провайдера из списка");
  if (isDemo() && (!DEMO_ALLOWED.has(input.cardProvider) || !DEMO_ALLOWED.has(input.sbpProvider))) throw forbidden("В демо-версии доступен только эмулятор: данные банка вводить нельзя");
  const cur = await loadOutletPay(o.id);
  const config: Record<string, Record<string, string>> = { ...cur.config };
  const secrets: SecretMap = { ...cur.secrets };
  const changedSecrets: string[] = [];
  for (const [pid, patch] of Object.entries(input.providers)) {
    const info = PROVIDER_BY_ID.get(pid);
    if (!info) continue;
    if (isDemo() && !DEMO_ALLOWED.has(pid)) continue;
    const c = { ...(config[pid] ?? {}) };
    for (const f of info.fields.filter((x) => !x.secret)) if (f.key in patch.config) c[f.key] = patch.config[f.key].trim();
    config[pid] = c;
    const sec = { ...(secrets[pid] ?? {}) };
    for (const f of info.fields.filter((x) => x.secret)) {
      const v = patch.secrets[f.key];
      if (v === null) { if (sec[f.key]) changedSecrets.push(`${pid}.${f.key}: удалён`); delete sec[f.key]; }
      else if (typeof v === "string" && v.trim()) { sec[f.key] = v.trim(); changedSecrets.push(`${pid}.${f.key}: обновлён`); }
    }
    secrets[pid] = sec;
  }
  const data = {
    cardProvider: input.cardProvider, sbpProvider: input.sbpProvider, allowManualCard: input.allowManualCard, cardTimeoutSec: input.cardTimeoutSec, sbpTimeoutSec: input.sbpTimeoutSec,
    config: config as Prisma.InputJsonValue, secretsEnc: encryptSecrets(secrets), updatedById: ctx.user.id,
  };
  await db.outletPaymentConfig.upsert({ where: { outletId: o.id }, create: { outletId: o.id, ...data }, update: data });
  await audit(ctx, "pos.payments.settings", "outlet", o.id, {
    summary: `${o.name}: карта — ${card.title}, СБП — ${sbp ? sbp.title : "не подключён"}${changedSecrets.length ? `; секреты: ${changedSecrets.join(", ")}` : ""}`,
  });
  return getPaymentSettings(ctx, o.id);
}

/** Проверка связи с провайдером. «Подключено» не пишем без реальной проверки: заготовки всегда отвечают «не подключено». */
export async function testPaymentConnection(ctx: AuthCtx, input: z.infer<typeof paymentTestSchema>) {
  const o = await settingsOutlet(ctx, input.outletId);
  const p = await loadOutletPay(o.id);
  const chosen = input.channel === "CARD" ? p.cardProvider : p.sbpProvider;
  let result: { ok: boolean; message: string };
  if (chosen === "manual") result = { ok: true, message: "Режим «вручную»: касса не связана с терминалом, проверять нечего. Кассир подтверждает карту сам." };
  else if (chosen === "none") result = { ok: false, message: "СБП не выбран: способ оплаты на кассе недоступен." };
  else {
    const adapter = adapterFor(p, chosen);
    result = adapter ? await adapter.test() : { ok: false, message: "Провайдер не найден" };
  }
  await db.outletPaymentConfig.upsert({
    where: { outletId: o.id },
    create: { outletId: o.id, cardProvider: p.cardProvider, sbpProvider: p.sbpProvider, lastTestAt: new Date(), lastTestOk: result.ok, lastTestMessage: result.message },
    update: { lastTestAt: new Date(), lastTestOk: result.ok, lastTestMessage: result.message },
  });
  const eff = effectiveChannel(input.channel, chosen);
  return { ...result, channel: input.channel, provider: chosen, emulated: eff.emulated, notConnected: eff.notConnected };
}

// ───────────────────────── Платёж на кассе ─────────────────────────

async function txOf(ctx: AuthCtx, id: string) {
  const t = await db.paymentTransaction.findUnique({ where: { id } });
  if (!t) throw notFound("Платёж не найден");
  await assertOutlet(ctx, t.outletId, t.legalEntityId);
  return t;
}

/** Начать оплату: сумма уходит провайдеру (на терминал или в QR СБП). Касса дальше опрашивает статус. Идемпотентно по clientId. */
export async function startPayment(actor: PosActor, input: z.infer<typeof payStartSchema>) {
  const ctx = actor.cashier;
  const o = await outletOf(ctx, input.outletId);
  const dup = await db.paymentTransaction.findUnique({ where: { clientId: input.clientId } });
  if (dup) {
    if (dup.outletId !== o.id) throw conflict("Платёж с этим идентификатором уже создан на другой точке");
    return viewOf(await refreshPayment(dup));
  }
  const shift = await openShiftFor(o.id);
  const pay = await loadOutletPay(o.id);
  const eff = channelsOf(pay)[input.channel === "CARD" ? "card" : "sbp"];
  if (eff.mode !== "provider" || !eff.provider) throw badRequest(eff.reason ?? (input.channel === "SBP" ? "СБП не подключён к этой точке" : "Терминал не подключён к кассе: подтвердите карту вручную"));
  const adapter = adapterFor(pay, eff.provider);
  if (!adapter) throw badRequest("Провайдер платежей не настроен");
  const ttl = input.channel === "CARD" ? pay.cardTimeoutSec : pay.sbpTimeoutSec;
  const row = await db.paymentTransaction.create({
    data: {
      clientId: input.clientId, legalEntityId: o.legalEntityId, outletId: o.id, shiftId: shift.id, provider: eff.provider, emulated: adapter.emulated, channel: input.channel,
      kind: "PAYMENT", status: "PENDING", amountKop: BigInt(input.amountKop), purpose: input.purpose, createdById: ctx.user.id, expiresAt: new Date(Date.now() + ttl * 1000),
    },
  });
  try {
    return viewOf(await applyState(row.id, await adapter.start(snapshotOf(row))));
  } catch (e) {
    const msg = e instanceof NotConnectedError ? e.message : `Провайдер не ответил: ${(e as Error).message}`;
    return viewOf(await applyState(row.id, { status: "ERROR", message: msg }));
  }
}

/** Состояние платежа: спрашивает провайдера и обновляет запись. Вызывается кассой каждую секунду-две. */
export async function getPayment(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "pos.use");
  return viewOf(await refreshPayment(await txOf(ctx, id)));
}

export async function listShiftPayments(ctx: AuthCtx, q: { outletId: string; shiftId?: string }) {
  assertPerm(ctx, "pos.use");
  await outletOf(ctx, q.outletId);
  const rows = await db.paymentTransaction.findMany({ where: { outletId: q.outletId, ...(q.shiftId ? { shiftId: q.shiftId } : {}) }, orderBy: { createdAt: "desc" }, take: 100 });
  return rows.map(viewOf);
}

/** Отменить ожидающий платёж (покупатель передумал). Если банк уже провёл оплату, вернётся её реальный статус. */
export async function cancelPayment(actor: PosActor, id: string) {
  const t = await txOf(actor.cashier, id);
  if (t.status !== "PENDING" || t.kind !== "PAYMENT") return viewOf(t);
  const adapter = adapterFor(await loadOutletPay(t.outletId), t.provider);
  let state;
  try {
    state = adapter ? await adapter.cancel(snapshotOf(t)) : { status: "CANCELLED" as const, message: "Отменено кассиром" };
  } catch {
    // Не дозвонились до провайдера: операцию не закрываем, чтобы не потерять оплату, если она всё же пройдёт.
    throw conflict("Нет связи с провайдером: отмена не подтверждена. Повторите через несколько секунд");
  }
  return viewOf(await applyState(t.id, state.status === "PENDING" ? { status: "CANCELLED", message: "Отменено кассиром" } : state));
}

/** Эмулятор: кассир «играет» за покупателя или банк. Для настоящих провайдеров недоступно. */
export async function emulateDecision(actor: PosActor, id: string, input: z.infer<typeof payEmulateSchema>) {
  const t = await txOf(actor.cashier, id);
  if (t.provider !== "emulator") throw forbidden("Это действие есть только у эмулятора");
  if (t.status !== "PENDING") return viewOf(t);
  const raw = { ...(t.raw as Record<string, unknown> | null ?? {}), emulator: { decision: input.decision } };
  await db.paymentTransaction.update({ where: { id: t.id }, data: { raw: raw as Prisma.InputJsonValue } });
  return viewOf(await refreshPayment(await txOf(actor.cashier, id)));
}

/**
 * Карта подтверждена вручную, когда терминал подключён к кассе, но не отвечает. Нужен руководитель (право pos.approve
 * или PIN руководителя), и настройка точки должна это разрешать.
 */
export async function manualPayment(actor: PosActor, input: z.infer<typeof payManualSchema>) {
  const ctx = actor.cashier;
  const o = await outletOf(ctx, input.outletId);
  const dup = await db.paymentTransaction.findUnique({ where: { clientId: input.clientId } });
  if (dup) {
    if (dup.outletId !== o.id || dup.legalEntityId !== o.legalEntityId || dup.createdById !== ctx.user.id) throw conflict("Идентификатор платежа уже используется");
    return viewOf(dup);
  }
  const shift = await openShiftFor(o.id);
  const pay = await loadOutletPay(o.id);
  if (channelsOf(pay).card.mode === "provider" && !pay.allowManualCard) throw forbidden("Ручное подтверждение карты отключено в настройках точки");
  const approvedById = await approver(actor, o.legalEntityId, o.id, input.approval, "подтверждение оплаты картой вручную");
  const t = await db.paymentTransaction.create({
    data: {
      clientId: input.clientId, legalEntityId: o.legalEntityId, outletId: o.id, shiftId: shift.id, provider: "manual", manual: true, channel: "CARD", kind: "PAYMENT", status: "APPROVED",
      amountKop: BigInt(input.amountKop), purpose: input.purpose, rrn: input.rrn ?? null, authCode: input.authCode ?? null, createdById: ctx.user.id, approvedById, finishedAt: new Date(),
      message: "Подтверждено вручную с разрешения руководителя",
    },
  });
  await audit(ctx, "pos.payment.manual", "paymentTransaction", t.id, { summary: `${o.name}: карта ${input.amountKop / 100} ₽ подтверждена вручную` });
  return viewOf(t);
}

/** Вернуть деньги по оплате, которая не попала в чек (покупатель заплатил, но продажу отменили). */
export async function reversePayment(actor: PosActor, id: string, input: z.infer<typeof payReverseSchema>) {
  const ctx = actor.cashier;
  const t = await txOf(ctx, id);
  if (t.kind !== "PAYMENT" || t.status !== "APPROVED") throw conflict("Вернуть можно только одобренную оплату");
  if (t.receiptId) throw conflict("Оплата уже закрыта чеком: оформите возврат по чеку");
  const o = await outletOf(ctx, t.outletId);
  const approvedById = await approver(actor, t.legalEntityId, t.outletId, input.approval, "возврат оплаты, не попавшей в чек");
  const shift = await db.posShift.findFirst({ where: { outletId: o.id, status: "OPEN" }, select: { id: true } });
  const done = await db.paymentTransaction.findMany({ where: { parentId: t.id, kind: "REFUND", status: "APPROVED" } });
  const left = Number(t.amountKop) - done.reduce((a, r) => a + Number(r.amountKop), 0);
  if (left <= 0) throw conflict("Оплата уже возвращена");
  const r = await refundOne(t, left, { outlet: o, shiftId: shift?.id ?? null, userId: ctx.user.id, key: "rev", purpose: "REVERSAL", approvedById });
  await audit(ctx, "pos.payment.reversed", "paymentTransaction", t.id, { summary: `${o.name}: возвращена оплата ${left / 100} ₽ (${t.channel === "SBP" ? "СБП" : "карта"}), не попавшая в чек: ${input.reason}` });
  return viewOf(r);
}
