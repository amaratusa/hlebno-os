import { db } from "../db";
import { assertEntity, assertPerm, type AuthCtx } from "../auth/context";
import { notFound } from "../errors";
import { computeBalances } from "./ops/stock";
import { atolSettings } from "./pos";
import { addDays, todayMsk } from "@/lib/dates";
import { coPurchaseStats, dailyTarget, expectedRestOfDay, lowStock, popularNow, pushBeforeClose, type ProductLite } from "@/lib/pos/insights";

const mskStart = (d: string) => new Date(`${d}T00:00:00+03:00`);

/** Понедельник недели (МСК) для даты YYYY-MM-DD. */
function monday(d: string) {
  const dow = new Date(`${d}T12:00:00Z`).getUTCDay();
  return addDays(d, -((dow + 6) % 7));
}

/**
 * Данные «умной кассы» для точки: выручка сегодня и за неделю, план дня, статистика совместных покупок,
 * популярное сейчас, что продать до закрытия и что заканчивается. Только правила и статистика продаж точки.
 */
export async function posInsights(ctx: AuthCtx, outletId: string, now = new Date()) {
  assertPerm(ctx, "pos.use");
  const outlet = await db.outlet.findUnique({ where: { id: outletId } });
  if (!outlet) throw notFound("Точка не найдена");
  assertEntity(ctx, outlet.legalEntityId);
  const s = await atolSettings();
  const today = todayMsk(now);
  const since = mskStart(addDays(today, -56));
  const sales = await db.sale.findMany({
    where: { outletId, soldAt: { gte: since, lte: now } },
    select: { soldAt: true, totalKop: true, isReturn: true, lines: { select: { productId: true, qtyMilli: true } } },
    orderBy: { soldAt: "desc" },
    take: 30_000,
  });

  // Выручка
  const net = (from: Date, to: Date) => sales.filter((x) => x.soldAt >= from && x.soldAt < to).reduce((a, x) => a + (x.isReturn ? -1 : 1) * Number(x.totalKop), 0);
  const todayStart = mskStart(today);
  const todaySales = sales.filter((x) => x.soldAt >= todayStart && !x.isReturn);
  const todayKop = net(todayStart, now);
  const weekStart = mskStart(monday(today));
  const weekKop = net(weekStart, now);
  const lastWeekKop = net(new Date(weekStart.getTime() - 7 * 86400_000), new Date(now.getTime() - 7 * 86400_000));
  const byDay = new Map<string, number>();
  for (const x of sales) {
    const d = todayMsk(x.soldAt);
    byDay.set(d, (byDay.get(d) ?? 0) + (x.isReturn ? -1 : 1) * Number(x.totalKop));
  }
  const targetKop = dailyTarget([...byDay.entries()].map(([date, totalKop]) => ({ date, totalKop })), today, s.dailyTargetKop);

  // Статистика
  const plain = sales.filter((x) => !x.isReturn).map((x) => ({ productIds: x.lines.map((l) => l.productId).filter((v): v is string => !!v), soldAt: x.soldAt, totalKop: Number(x.totalKop) }));
  const coStats = coPurchaseStats(plain);
  const products = await db.product.findMany({ where: { isActive: true, priceKop: { not: null } }, include: { category: true, stockItem: true } });
  const lite: ProductLite[] = products.map((p) => ({ id: p.id, name: p.name, groupId: p.categoryId, groupName: p.category?.name ?? null, priceKop: Number(p.priceKop), isWeighted: p.isWeighted || p.unit === "кг", shelfLifeHours: p.shelfLifeHours }));
  const popular = popularNow(plain.filter((x) => x.soldAt >= mskStart(addDays(today, -28))), now, lite);

  // Витрина: остатки готовой продукции на складе точки
  const wh = await db.warehouse.findFirst({ where: { outletId, isArchived: false }, orderBy: { createdAt: "asc" } });
  let push: ReturnType<typeof pushBeforeClose> = [], low: ReturnType<typeof lowStock> = [];
  if (wh) {
    const bal = await computeBalances([outlet.legalEntityId], wh.id);
    const itemToProduct = new Map(products.filter((p) => p.stockItem).map((p) => [p.stockItem!.id, p.id]));
    const stock = bal.filter((b) => itemToProduct.has(b.itemId)).map((b) => ({ productId: itemToProduct.get(b.itemId)!, onHandMilli: b.qtyMilli }));
    const lines28 = sales.filter((x) => !x.isReturn && x.soldAt >= mskStart(addDays(today, -28))).flatMap((x) => x.lines.filter((l) => l.productId).map((l) => ({ productId: l.productId!, qtyMilli: l.qtyMilli, soldAt: x.soldAt })));
    push = pushBeforeClose(stock, expectedRestOfDay(lines28, now, s.closeHour, 28), lite, now, s.closeHour);
    const perHour = new Map<string, number>();
    const recent = lines28.filter((l) => l.soldAt >= mskStart(addDays(today, -14)));
    for (const l of recent) perHour.set(l.productId, (perHour.get(l.productId) ?? 0) + l.qtyMilli);
    for (const [k, v] of perHour) perHour.set(k, Math.round(v / (14 * 12)));
    low = lowStock(stock, perHour, lite);
  }

  return {
    revenue: {
      todayKop, weekKop, lastWeekKop, receiptsToday: todaySales.length,
      averageKop: todaySales.length ? Math.round(todaySales.reduce((a, x) => a + Number(x.totalKop), 0) / todaySales.length) : 0,
      targetKop, targetAuto: s.dailyTargetKop === 0,
    },
    coStats, popular, push, low, closeHour: s.closeHour, generatedAt: now.toISOString(),
  };
}
