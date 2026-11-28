import { db } from "../db";
import { assertAnyPerm, type AuthCtx } from "../auth/context";
import { addDays } from "@/lib/dates";
import { PROVIDER_BY_ID } from "@/lib/pos/payments";

const mskRange = (from: string, to: string) => ({ gte: new Date(`${from}T00:00:00+03:00`), lt: new Date(`${addDays(to, 1)}T00:00:00+03:00`) });
const dayMsk = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

interface DayRow { date: string; receiptCardKop: number; receiptSbpKop: number; txCardKop: number; txSbpKop: number }

/**
 * Сверка платежей с чеками за период: сколько провели провайдеры (терминал, СБП) и сколько записано в чеках кассы.
 * Нужна для сверки с выпиской банка: сумма по провайдеру за день должна сойтись с реестром банка, а чеки кассы — с платежами.
 * Расхождение значит, что деньги принял банк, а чека нет (или наоборот): такие платежи показаны отдельно.
 * Карта в чеках хранится вместе с СБП (безналичные), здесь она разделена.
 */
export async function paymentsReconciliation(ctx: AuthCtx, q: { from: string; to: string; outletId?: string }) {
  assertAnyPerm(ctx, "sales.view", "finance.view");
  const r = mskRange(q.from, q.to);
  const scope = { legalEntityId: { in: ctx.legalEntityIds }, ...(q.outletId ? { outletId: q.outletId } : {}) };
  const [receipts, txs, others, outlets] = await Promise.all([
    db.posReceipt.findMany({ where: { ...scope, soldAt: { gte: r.gte, lt: r.lt }, status: { not: "CANCELLED" } }, select: { type: true, cashKop: true, cardKop: true, sbpKop: true, soldAt: true, payments: { select: { id: true }, take: 1 } } }),
    db.paymentTransaction.findMany({
      where: { ...scope, status: "APPROVED", OR: [{ receipt: { soldAt: { gte: r.gte, lt: r.lt } } }, { receiptId: null, createdAt: { gte: r.gte, lt: r.lt } }] },
      include: { receipt: { select: { soldAt: true, number: true } }, refunds: { select: { amountKop: true, status: true } }, outlet: { select: { name: true } } },
    }),
    db.paymentTransaction.groupBy({ by: ["provider", "channel", "status"], where: { ...scope, status: { in: ["DECLINED", "CANCELLED", "EXPIRED", "ERROR"] }, createdAt: { gte: r.gte, lt: r.lt } }, _count: { _all: true }, _sum: { amountKop: true } }),
    db.outlet.findMany({ where: { legalEntityId: { in: ctx.legalEntityIds } }, select: { id: true, name: true } }),
  ]);

  const days = new Map<string, DayRow>();
  const day = (d: string) => days.get(d) ?? days.set(d, { date: d, receiptCardKop: 0, receiptSbpKop: 0, txCardKop: 0, txSbpKop: 0 }).get(d)!;
  let receiptCash = 0, receiptCard = 0, receiptSbp = 0;
  // Чеки с безналичной оплатой, у которых нет ни одной платёжной операции, пробиты до подключения платежей: в сверку не входят.
  const legacy = { count: 0, kop: 0 };
  for (const x of receipts) {
    const sign = x.type === "SALE" ? 1 : -1;
    if (Number(x.cardKop) > 0 && x.payments.length === 0) { legacy.count++; legacy.kop += sign * Number(x.cardKop); continue; }
    const sbp = Number(x.sbpKop), card = Number(x.cardKop) - sbp;
    receiptCash += sign * Number(x.cashKop); receiptCard += sign * card; receiptSbp += sign * sbp;
    const d = day(dayMsk(x.soldAt));
    d.receiptCardKop += sign * card; d.receiptSbpKop += sign * sbp;
  }

  const groups = new Map<string, { provider: string; providerTitle: string; emulated: boolean; channel: "CARD" | "SBP"; paymentsCount: number; paymentsKop: number; refundsCount: number; refundsKop: number; manualCount: number; manualKop: number; declined: number; cancelled: number; expired: number; errors: number }>();
  const grp = (provider: string, channel: "CARD" | "SBP", emulated: boolean) => {
    const k = `${provider}:${channel}`;
    return groups.get(k) ?? groups.set(k, { provider, providerTitle: PROVIDER_BY_ID.get(provider)?.title ?? provider, emulated, channel, paymentsCount: 0, paymentsKop: 0, refundsCount: 0, refundsKop: 0, manualCount: 0, manualKop: 0, declined: 0, cancelled: 0, expired: 0, errors: 0 }).get(k)!;
  };
  let txCard = 0, txSbp = 0;
  const orphans: { id: string; createdAt: string; outlet: string; provider: string; channel: "CARD" | "SBP"; purpose: string; amountKop: number; remainingKop: number; emulated: boolean }[] = [];
  for (const t of txs) {
    const amount = Number(t.amountKop);
    const g = grp(t.provider, t.channel, t.emulated);
    const sign = t.kind === "PAYMENT" ? 1 : -1;
    if (t.kind === "PAYMENT") { g.paymentsCount++; g.paymentsKop += amount; } else { g.refundsCount++; g.refundsKop += amount; }
    if (t.manual && t.kind === "PAYMENT") { g.manualCount++; g.manualKop += amount; }
    if (t.channel === "SBP") txSbp += sign * amount; else txCard += sign * amount;
    const d = day(dayMsk(t.receipt?.soldAt ?? t.createdAt));
    if (t.channel === "SBP") d.txSbpKop += sign * amount; else d.txCardKop += sign * amount;
    if (t.kind === "PAYMENT" && !t.receiptId) {
      const remaining = amount - t.refunds.filter((x) => x.status === "APPROVED").reduce((a, x) => a + Number(x.amountKop), 0);
      if (remaining > 0) orphans.push({ id: t.id, createdAt: t.createdAt.toISOString(), outlet: t.outlet.name, provider: t.provider, channel: t.channel, purpose: t.purpose, amountKop: amount, remainingKop: remaining, emulated: t.emulated });
    }
  }
  for (const o of others) {
    const g = grp(o.provider, o.channel, o.provider === "emulator");
    const n = o._count._all;
    if (o.status === "DECLINED") g.declined += n; else if (o.status === "CANCELLED") g.cancelled += n; else if (o.status === "EXPIRED") g.expired += n; else g.errors += n;
  }

  const dayRows = [...days.values()].sort((a, b) => a.date.localeCompare(b.date)).map((d) => ({ ...d, diffCardKop: d.txCardKop - d.receiptCardKop, diffSbpKop: d.txSbpKop - d.receiptSbpKop }));
  const diffCard = txCard - receiptCard, diffSbp = txSbp - receiptSbp;
  return {
    period: { from: q.from, to: q.to }, outletId: q.outletId ?? null, outlets,
    receipts: { cashKop: receiptCash, cardKop: receiptCard, sbpKop: receiptSbp, totalKop: receiptCash + receiptCard + receiptSbp, count: receipts.length },
    legacy,
    transactions: { cardKop: txCard, sbpKop: txSbp },
    diff: { cardKop: diffCard, sbpKop: diffSbp },
    providers: [...groups.values()].sort((a, b) => a.providerTitle.localeCompare(b.providerTitle, "ru") || a.channel.localeCompare(b.channel)).map((g) => ({ ...g, netKop: g.paymentsKop - g.refundsKop })),
    days: dayRows,
    orphans,
    ok: diffCard === 0 && diffSbp === 0 && orphans.length === 0,
  };
}
