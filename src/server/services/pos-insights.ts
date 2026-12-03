import { assertOutlet } from "../auth/outlet-scope";
import { db } from "../db";
import { can, type AuthCtx } from "../auth/context";
import { notFound } from "../errors";
import { computeBalances } from "./ops/stock";
import { atolSettings, resolveActor } from "./pos";
import { addDays, toDateOnly, todayMsk } from "@/lib/dates";
import { computeNorm, emptyShiftData, type ShiftStat } from "@/lib/calc/earnings";
import { shiftTotals, type ShiftReceiptLite } from "@/lib/pos/calc";
import { coPurchaseStats, dailyTarget, expectedRestOfDay, lowStock, popularNow, pushBeforeClose, type ProductLite } from "@/lib/pos/insights";

const mskStart = (d: string) => new Date(`${d}T00:00:00+03:00`);

/** Понедельник недели (МСК) для даты YYYY-MM-DD. */
function monday(d: string) {
  const dow = new Date(`${d}T12:00:00Z`).getUTCDay();
  return addDays(d, -((dow + 6) % 7));
}

const RECEIPT_LITE = {
  type: true, status: true, totalKop: true, cashKop: true, cardKop: true, sbpKop: true,
  discountKop: true, payKind: true, prepaidOffsetKop: true, soldAt: true, shiftId: true,
} as const;

function lite(r: {
  type: "SALE" | "REFUND";
  status: "PENDING" | "FISCALIZED" | "FAILED" | "CANCELLED";
  totalKop: bigint;
  cashKop: bigint;
  cardKop: bigint;
  sbpKop: bigint;
  discountKop: bigint;
  payKind: ShiftReceiptLite["payKind"];
  prepaidOffsetKop: bigint;
}): ShiftReceiptLite {
  return {
    type: r.type, status: r.status, totalKop: Number(r.totalKop), cashKop: Number(r.cashKop),
    cardKop: Number(r.cardKop), sbpKop: Number(r.sbpKop), discountKop: Number(r.discountKop),
    payKind: r.payKind, prepaidOffsetKop: Number(r.prepaidOffsetKop),
  };
}

/** В помощнике считаем только пробитые чеки: выручка минус возвраты, без предоплат. */
function netOf(receipts: Parameters<typeof lite>[0][]) {
  return shiftTotals(0, receipts.filter((r) => r.status === "FISCALIZED").map(lite), []);
}

/** Личная норма кассира на сегодня — та же формула, что в «Мой заработок». */
async function personalNorm(legalEntityId: string, userId: string, outletId: string, today: string) {
  const from = new Date(`${addDays(today, -180)}T00:00:00.000Z`);
  const until = new Date(`${today}T00:00:00.000Z`);
  const [settings, profile, stats] = await Promise.all([
    db.earningSettings.findUnique({ where: { legalEntityId } }),
    db.earningProfile.findUnique({ where: { userId } }),
    db.cashierShiftStat.findMany({
      where: { legalEntityId, date: { gte: from, lt: until }, OR: [{ userId }, { outletId }] },
      select: { userId: true, outletId: true, date: true, revenueKop: true, receipts: true },
    }),
  ]);
  if (profile && !profile.normEnabled) {
    return { targetKop: 0, targetExplain: "Норма отключена", coldStart: false };
  }
  const toStat = (s: (typeof stats)[number]): ShiftStat => ({
    userId: s.userId, outletId: s.outletId, date: toDateOnly(s.date)!, revenueKop: Number(s.revenueKop), receipts: s.receipts, data: emptyShiftData(),
  });
  const own = stats.filter((s) => s.userId === userId).map(toStat);
  const peers = stats.filter((s) => s.userId !== userId && s.outletId === outletId).map(toStat);
  const norm = computeNorm({
    own, peers, date: today, outletId,
    upliftBp: settings?.normUpliftBp ?? 500,
    defaultNormKop: Number(settings?.defaultNormKop ?? 3_500_000),
    overrideKop: profile?.normOverrideKop == null ? null : Number(profile.normOverrideKop),
  });
  return { targetKop: norm.normKop, targetExplain: norm.explain, coldStart: norm.coldStart };
}

/**
 * Данные «умной кассы» для точки: подсказки по продажам и остаткам.
 * Итоги точки (день, неделя, план) отдаём только с правом pos.outletStats.
 * Продавцу — личные цифры: текущая смена (обнуляется при новой смене), цель на день и неделя.
 */
export async function posInsights(ctx: AuthCtx, outletId: string, now = new Date(), cashierCookie: string | null = null) {
  const actor = await resolveActor(ctx, cashierCookie);
  const cashier = actor.cashier;
  const outlet = await db.outlet.findUnique({ where: { id: outletId } });
  if (!outlet) throw notFound("Точка не найдена");
  await assertOutlet(ctx, outlet.id, outlet.legalEntityId);
  await assertOutlet(cashier, outlet.id, outlet.legalEntityId);
  // Итоги точки — только если кассир за кассой имеет право их видеть (не продавец).
  const showOutlet = can(cashier, "pos.outletStats");
  const s = await atolSettings();
  const today = todayMsk(now);
  const since = mskStart(addDays(today, -56));
  const weekStart = mskStart(monday(today));
  const todayStart = mskStart(today);
  const lastWeekFrom = new Date(weekStart.getTime() - 7 * 86400_000);
  const lastWeekTo = new Date(now.getTime() - 7 * 86400_000);

  const openShift = await db.posShift.findFirst({
    where: { outletId, status: "OPEN" },
    select: { id: true, number: true },
  });

  const [sales, myReceipts, norm] = await Promise.all([
    db.sale.findMany({
      where: { outletId, soldAt: { gte: since, lte: now } },
      select: { soldAt: true, totalKop: true, isReturn: true, lines: { select: { productId: true, qtyMilli: true } }, posReceipt: { select: { cashierId: true } } },
      orderBy: { soldAt: "desc" },
      take: 30_000,
    }),
    db.posReceipt.findMany({
      where: {
        outletId,
        cashierId: cashier.user.id,
        OR: [{ soldAt: { gte: since, lte: now } }, ...(openShift ? [{ shiftId: openShift.id }] : [])],
      },
      select: RECEIPT_LITE,
    }),
    personalNorm(outlet.legalEntityId, cashier.user.id, outletId, today),
  ]);

  const shiftReceipts = openShift ? myReceipts.filter((r) => r.shiftId === openShift.id) : [];
  const shiftT = netOf(shiftReceipts);
  const todayT = netOf(myReceipts.filter((r) => r.soldAt >= todayStart && r.soldAt <= now));
  const weekT = netOf(myReceipts.filter((r) => r.soldAt >= weekStart && r.soldAt <= now));
  const lastWeekT = netOf(myReceipts.filter((r) => r.soldAt >= lastWeekFrom && r.soldAt < lastWeekTo));

  const mine = {
    shiftId: openShift?.id ?? null,
    shiftNumber: openShift?.number ?? null,
    shiftKop: shiftT.netKop,
    shiftReceipts: shiftT.salesCount,
    shiftAverageKop: shiftT.averageKop,
    shiftRefundsKop: shiftT.refundsKop,
    todayKop: todayT.netKop,
    todayReceipts: todayT.salesCount,
    todayAverageKop: todayT.averageKop,
    weekKop: weekT.netKop,
    lastWeekKop: lastWeekT.netKop,
    targetKop: norm.targetKop,
    targetExplain: norm.targetExplain,
    coldStart: norm.coldStart,
  };

  // Выручка точки — для руководителей. Считаем как раньше: все продажи точки за деловой день.
  let outletRev: {
    todayKop: number; weekKop: number; lastWeekKop: number; receiptsToday: number; averageKop: number; targetKop: number; targetAuto: boolean;
  } | undefined;
  if (showOutlet) {
    const net = (from: Date, to: Date) => sales.filter((x) => x.soldAt >= from && x.soldAt < to).reduce((a, x) => a + (x.isReturn ? -1 : 1) * Number(x.totalKop), 0);
    const todaySales = sales.filter((x) => x.soldAt >= todayStart && !x.isReturn);
    const todayKop = net(todayStart, now);
    const weekKop = net(weekStart, now);
    const lastWeekKop = net(lastWeekFrom, lastWeekTo);
    const byDay = new Map<string, number>();
    for (const x of sales) {
      const d = todayMsk(x.soldAt);
      byDay.set(d, (byDay.get(d) ?? 0) + (x.isReturn ? -1 : 1) * Number(x.totalKop));
    }
    const targetKop = dailyTarget([...byDay.entries()].map(([date, totalKop]) => ({ date, totalKop })), today, s.dailyTargetKop);
    outletRev = {
      todayKop, weekKop, lastWeekKop, receiptsToday: todaySales.length,
      averageKop: todaySales.length ? Math.round(todaySales.reduce((a, x) => a + Number(x.totalKop), 0) / todaySales.length) : 0,
      targetKop, targetAuto: s.dailyTargetKop === 0,
    };
  }

  // Подсказки: остатки и «до закрытия» — по точке. Популярное и «к чеку» у продавца — только по его чекам.
  const tipSales = showOutlet ? sales : sales.filter((x) => x.posReceipt?.cashierId === cashier.user.id);
  const plain = tipSales.filter((x) => !x.isReturn).map((x) => ({ productIds: x.lines.map((l) => l.productId).filter((v): v is string => !!v), soldAt: x.soldAt, totalKop: Number(x.totalKop) }));
  const coStats = coPurchaseStats(plain);
  const products = await db.product.findMany({ where: { isActive: true, priceKop: { not: null } }, include: { category: true, stockItem: true } });
  const liteProducts: ProductLite[] = products.map((p) => ({ id: p.id, name: p.name, groupId: p.categoryId, groupName: p.category?.name ?? null, priceKop: Number(p.priceKop), isWeighted: p.isWeighted || p.unit === "кг", shelfLifeHours: p.shelfLifeHours }));
  const popular = popularNow(plain.filter((x) => x.soldAt >= mskStart(addDays(today, -28))), now, liteProducts);

  const wh = await db.warehouse.findFirst({ where: { outletId, isArchived: false }, orderBy: { createdAt: "asc" } });
  let push: ReturnType<typeof pushBeforeClose> = [], low: ReturnType<typeof lowStock> = [];
  if (wh) {
    const bal = await computeBalances([outlet.legalEntityId], wh.id);
    const itemToProduct = new Map(products.filter((p) => p.stockItem).map((p) => [p.stockItem!.id, p.id]));
    const stock = bal.filter((b) => itemToProduct.has(b.itemId)).map((b) => ({ productId: itemToProduct.get(b.itemId)!, onHandMilli: b.qtyMilli }));
    const lines28 = sales.filter((x) => !x.isReturn && x.soldAt >= mskStart(addDays(today, -28))).flatMap((x) => x.lines.filter((l) => l.productId).map((l) => ({ productId: l.productId!, qtyMilli: l.qtyMilli, soldAt: x.soldAt })));
    push = pushBeforeClose(stock, expectedRestOfDay(lines28, now, s.closeHour, 28), liteProducts, now, s.closeHour);
    const perHour = new Map<string, number>();
    const recent = lines28.filter((l) => l.soldAt >= mskStart(addDays(today, -14)));
    for (const l of recent) perHour.set(l.productId, (perHour.get(l.productId) ?? 0) + l.qtyMilli);
    for (const [k, v] of perHour) perHour.set(k, Math.round(v / (14 * 12)));
    low = lowStock(stock, perHour, liteProducts);
  }

  return {
    scope: showOutlet ? "outlet" as const : "personal" as const,
    mine,
    ...(outletRev ? { outlet: outletRev } : {}),
    coStats, popular, push, low, closeHour: s.closeHour, generatedAt: now.toISOString(),
  };
}
