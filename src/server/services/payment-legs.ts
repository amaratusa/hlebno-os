import { randomUUID } from "node:crypto";
import type { PaymentTransaction, Prisma } from "@/generated/prisma/client";
import { db } from "../db";
import { badRequest, conflict } from "../errors";
import { logSync } from "../integrations/http";
import { NotConnectedError } from "../payments/types";
import { PROVIDER_BY_ID, type PaymentChannel } from "@/lib/pos/payments";
import { adapterFor, applyState, channelsOf, loadOutletPay, snapshotOf } from "./payment-core";

type Tx = Prisma.TransactionClient | typeof db;

/** Безналичная часть чека, проверенная по платежам: чем закрыта карта и СБП. */
export interface PayLegs {
  /** Безналичные всего (карта и СБП). */
  cardKop: number;
  sbpKop: number;
  /** Одобренные платежи терминала/СБП, которые привяжутся к чеку. */
  txIds: string[];
  /** Карта подтверждена кассиром вручную (терминал без связи с кассой или офлайн): платёж создаётся при записи чека. */
  manualCard: { amountKop: number; rrn: string | null; authCode: string | null; offline: boolean } | null;
  rrn: string | null;
  authCode: string | null;
}

export const NO_LEGS: PayLegs = { cardKop: 0, sbpKop: 0, txIds: [], manualCard: null, rrn: null, authCode: null };

/**
 * Проверка безналичной части перед записью чека: карта и СБП должны быть закрыты одобренными платежами этой точки
 * (чек пробивается только после одобрения банком). Исключения: карта при ручном подтверждении (терминал не связан с кассой)
 * и при записи из офлайн-очереди; СБП вручную подтвердить нельзя никогда.
 */
export async function preparePayLegs(p: {
  outlet: { id: string }; cardKop: number; sbpKop: number; paymentIds: string[]; offline: boolean; cardRrn?: string | null; cardAuthCode?: string | null; client?: Tx;
}): Promise<PayLegs> {
  const client = p.client ?? db;
  const cardOnly = p.cardKop - p.sbpKop;
  if (p.sbpKop < 0 || cardOnly < 0) throw badRequest("Сумма по СБП не может быть больше безналичной части");
  const ids = [...new Set(p.paymentIds)];
  if (!ids.length && p.cardKop === 0) return NO_LEGS;
  const txs = ids.length ? await client.paymentTransaction.findMany({ where: { id: { in: ids } } }) : [];
  if (txs.length !== ids.length) throw badRequest("Платёж не найден: проведите оплату заново");
  for (const t of txs) {
    if (t.outletId !== p.outlet.id) throw badRequest("Платёж проведён на другой точке");
    if (t.kind !== "PAYMENT") throw badRequest("Это возврат, а не оплата");
    if (t.status !== "APPROVED") throw badRequest("Оплата не подтверждена банком");
    if (t.receiptId) throw conflict("Эта оплата уже закрыта другим чеком");
  }
  const sum = (ch: PaymentChannel) => txs.filter((t) => t.channel === ch).reduce((a, t) => a + Number(t.amountKop), 0);
  const card = sum("CARD"), sbp = sum("SBP");
  if (sbp !== p.sbpKop) throw badRequest(p.sbpKop === 0 ? "Есть оплата по СБП, но в чеке она не указана" : "Оплата по СБП не подтверждена банком на всю сумму");
  const pay = await loadOutletPay(p.outlet.id, client);
  let manualCard: PayLegs["manualCard"] = null;
  if (card !== cardOnly) {
    if (card !== 0) throw badRequest("Подтверждённая оплата картой не совпадает с суммой в чеке");
    // Карты в платежах нет вовсе: допустимо только при ручном подтверждении или в офлайне.
    const mode = channelsOf(pay).card.mode;
    if (mode === "provider" && !p.offline) throw badRequest("Оплата картой не подтверждена терминалом. Проведите оплату на терминале или подтвердите вручную (нужен руководитель)");
    manualCard = { amountKop: cardOnly, rrn: p.cardRrn ?? null, authCode: p.cardAuthCode ?? null, offline: p.offline };
  }
  const first = txs.find((t) => t.channel === "CARD");
  return { cardKop: p.cardKop, sbpKop: p.sbpKop, txIds: txs.map((t) => t.id), manualCard, rrn: first?.rrn ?? manualCard?.rrn ?? null, authCode: first?.authCode ?? manualCard?.authCode ?? null };
}

/** Привязать платежи к записанному чеку (в той же транзакции, что и чек). */
export async function linkPayLegs(tx: Tx, legs: PayLegs, c: { outlet: { id: string; legalEntityId: string }; receiptId: string; shiftId: string; userId: string; purpose: string }) {
  if (legs.txIds.length) {
    const r = await tx.paymentTransaction.updateMany({ where: { id: { in: legs.txIds }, receiptId: null, status: "APPROVED" }, data: { receiptId: c.receiptId, shiftId: c.shiftId, purpose: c.purpose } });
    if (r.count !== legs.txIds.length) throw conflict("Оплата уже закрыта другим чеком — обновите кассу");
  }
  if (legs.manualCard) {
    await tx.paymentTransaction.create({
      data: {
        clientId: `manual-${randomUUID()}`, legalEntityId: c.outlet.legalEntityId, outletId: c.outlet.id, shiftId: c.shiftId, provider: "manual", manual: true,
        channel: "CARD", kind: "PAYMENT", status: "APPROVED", amountKop: BigInt(legs.manualCard.amountKop), purpose: c.purpose, receiptId: c.receiptId,
        rrn: legs.manualCard.rrn, authCode: legs.manualCard.authCode, offline: legs.manualCard.offline, createdById: c.userId, finishedAt: new Date(),
        message: legs.manualCard.offline ? "Подтверждено кассиром без связи (офлайн)" : "Подтверждено кассиром вручную",
      },
    });
  }
}

/** Чек-возврат закрывается возвратами банка: привязываем их к чеку. */
export async function linkRefundTxs(tx: Tx, ids: string[], receiptId: string, shiftId: string) {
  if (ids.length) await tx.paymentTransaction.updateMany({ where: { id: { in: ids } }, data: { receiptId, shiftId } });
}

interface RefundCtx {
  outlet: { id: string; legalEntityId: string };
  shiftId: string | null;
  userId: string;
  /** Ключ идемпотентности операции (clientId возврата): повтор того же запроса не проведёт возврат дважды. */
  key: string;
  purpose: string;
  approvedById?: string | null;
  /** RRN карточной оплаты, проведённой до появления платежей: для ручного возврата на терминале. */
  legacyRrn?: string | null;
}

const remainingOf = (t: PaymentTransaction & { refunds: { amountKop: bigint; status: string }[] }) =>
  Number(t.amountKop) - t.refunds.filter((r) => r.status === "APPROVED").reduce((a, r) => a + Number(r.amountKop), 0);

/** Провести один возврат у провайдера исходного платежа. Возвращает одобренную операцию или бросает понятную ошибку. */
export async function refundOne(parent: PaymentTransaction, amountKop: number, c: RefundCtx): Promise<PaymentTransaction> {
  const clientId = `${c.key}:${parent.id}`.slice(0, 120);
  let row = await db.paymentTransaction.findUnique({ where: { clientId } });
  if (row?.status === "APPROVED") return row;
  const data = {
    legalEntityId: c.outlet.legalEntityId, outletId: c.outlet.id, shiftId: c.shiftId, provider: parent.provider, emulated: parent.emulated, manual: parent.manual,
    channel: parent.channel, kind: "REFUND" as const, amountKop: BigInt(amountKop), purpose: c.purpose, parentId: parent.id, createdById: c.userId, approvedById: c.approvedById ?? null,
  };
  if (!row) row = await db.paymentTransaction.create({ data: { clientId, status: "PENDING", ...data } });
  else row = await db.paymentTransaction.update({ where: { id: row.id }, data: { status: "PENDING", message: null, finishedAt: null, ...data } });
  const label = PROVIDER_BY_ID.get(parent.provider)?.title ?? parent.provider;
  if (parent.manual) {
    // Платёж подтверждал кассир, терминал не связан с кассой: возврат делает кассир на терминале (по RRN), система его фиксирует.
    return applyState(row.id, { status: "APPROVED", rrn: parent.rrn, message: "Возврат подтверждён кассиром на терминале" });
  }
  const pay = await loadOutletPay(c.outlet.id);
  const adapter = adapterFor(pay, parent.provider);
  if (!adapter) {
    await applyState(row.id, { status: "ERROR", message: "Провайдер платежа больше не настроен" });
    throw conflict(`Возврат невозможен: провайдер «${label}» не настроен на этой точке`);
  }
  try {
    const s = await adapter.refund(snapshotOf(row, parent));
    const done = await applyState(row.id, s.status === "PENDING" ? { ...s, status: "ERROR", message: s.message ?? "Банк ещё обрабатывает возврат" } : s);
    if (done.status === "APPROVED") {
      await logSync("payments", "refund", "OK", `Возврат ${amountKop / 100} ₽ по ${parent.channel === "SBP" ? "СБП" : "карте"} (${label})`);
      return done;
    }
    throw conflict(`Банк не провёл возврат: ${done.message ?? "отказ"}. Деньги покупателю не возвращены, чек возврата не создан`);
  } catch (e) {
    if (e instanceof NotConnectedError) {
      await applyState(row.id, { status: "ERROR", message: e.message });
      throw conflict(`Возврат невозможен: ${e.message}`);
    }
    throw e;
  }
}

/**
 * Вернуть деньги покупателю через тех же провайдеров, что принимали оплату: по карте и СБП исходных чеков,
 * сначала самые старые платежи. Карта, оплаченная до подключения платежей, возвращается вручную на терминале.
 * Вызывается до создания чека возврата: если банк отказал, чек не создаётся.
 */
export async function refundThroughProviders(p: RefundCtx & { sourceReceiptIds: string[]; cardKop: number; sbpKop: number }): Promise<string[]> {
  const out: string[] = [];
  for (const [channel, need] of [["CARD", p.cardKop], ["SBP", p.sbpKop]] as const) {
    let left = need;
    if (left <= 0) continue;
    const parents = await db.paymentTransaction.findMany({
      where: { receiptId: { in: p.sourceReceiptIds }, channel, kind: "PAYMENT", status: "APPROVED" }, include: { refunds: { select: { amountKop: true, status: true } } }, orderBy: { createdAt: "asc" },
    });
    for (const parent of parents) {
      if (left <= 0) break;
      // Возврат, начатый этим же запросом ранее (повтор после сбоя), считается уже сделанным и занимает свою долю.
      const done = await db.paymentTransaction.findUnique({ where: { clientId: `${p.key}:${parent.id}`.slice(0, 120) } });
      const rem = remainingOf(parent) + (done?.status === "APPROVED" ? Number(done.amountKop) : 0);
      const part = Math.min(left, rem);
      if (part <= 0) continue;
      out.push((await refundOne(parent, part, p)).id);
      left -= part;
    }
    if (left > 0) {
      if (channel === "SBP") throw conflict("Нет подтверждённой оплаты по СБП, из которой можно вернуть деньги");
      const key = `${p.key}:legacy`.slice(0, 120);
      const ex = await db.paymentTransaction.findUnique({ where: { clientId: key } });
      const row = ex ?? await db.paymentTransaction.create({
        data: {
          clientId: key, legalEntityId: p.outlet.legalEntityId, outletId: p.outlet.id, shiftId: p.shiftId, provider: "manual", manual: true, channel: "CARD", kind: "REFUND", status: "APPROVED",
          amountKop: BigInt(left), purpose: p.purpose, rrn: p.legacyRrn ?? null, createdById: p.userId, approvedById: p.approvedById ?? null, finishedAt: new Date(),
          message: "Возврат на терминале подтверждён кассиром (оплата проведена без платежей в системе)",
        },
      });
      out.push(row.id);
    }
  }
  return out;
}
