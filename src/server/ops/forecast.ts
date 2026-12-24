import "server-only";
import { db } from "@/server/db";
import type { AuthCtx } from "@/server/auth/context";
import { addDays, parseDateOnly, toDateOnly, todayMsk } from "@/lib/dates";
import { WEEKDAY_LONG, weekdayMsk } from "@/lib/calc/forecast";
import { movementSign } from "@/lib/calc/stock";
import {
  expiringWithin, ingredientCapacity, intelligenceDemand, surplusRisk,
  type ExpiryBatch, type IngredientCapacity, type SurplusRisk,
} from "@/lib/calc/intelligence";
import { contextFactors, type ContextFactors } from "@/lib/calc/weather-season";
import { getWeatherForecast, weatherDayFor, type WeatherForecast } from "./weather";
import { primaryLegalEntityId } from "./api-auth";

const BASE_MINIMUM_QTY = 10;
/** Активные заказы: не отменённые и ещё не выданные. */
const ACTIVE_ORDER_STATUSES = ["NEW", "CONFIRMED", "IN_PRODUCTION", "READY", "DELIVERING"] as const;

function toMskDateStr(d: Date): string {
  const msk = new Date(d.getTime() + 3 * 3600 * 1000);
  return msk.toISOString().slice(0, 10);
}
const mskStart = (d: string) => new Date(d + "T00:00:00+03:00");

export interface SmartBakePlanOptions {
  date?: string;
  bufferPct?: number;
  /** Уже загруженный прогноз погоды (чтобы не ходить в сеть дважды). */
  weather?: WeatherForecast;
}

export async function getSmartBakePlan(ctx: AuthCtx, opts?: SmartBakePlanOptions) {
  const legalEntityId = primaryLegalEntityId(ctx);
  const today = todayMsk();
  const targetDate = opts?.date && /^\d{4}-\d{2}-\d{2}$/.test(opts.date) ? opts.date : addDays(today, 1);
  const bufferPct = Number.isFinite(opts?.bufferPct) ? Math.max(0, Math.min(100, Number(opts?.bufferPct))) : 10;
  const targetWeekday = weekdayMsk(targetDate);
  const fromDateStr = addDays(today, -28);
  const since = mskStart(fromDateStr);
  const todayStart = mskStart(today);
  const from14 = addDays(today, -14);

  const weather = opts?.weather ?? (await getWeatherForecast(ctx));
  const context: ContextFactors = contextFactors(targetDate, weatherDayFor(weather, targetDate));

  const [recipes, products, warehouses, posLines, orderLines, stockItems, preorderLines] = await Promise.all([
    db.recipe.findMany({
      orderBy: [{ name: "asc" }, { version: "desc" }],
      select: {
        id: true, name: true, version: true, yieldQty: true, productId: true,
        ingredients: { select: { itemId: true, qtyMilli: true, item: { select: { name: true, unit: true } } } },
      },
    }),
    db.product.findMany({
      where: { isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true, unit: true, category: { select: { name: true } } },
    }),
    db.warehouse.findMany({
      where: { legalEntityId, isArchived: false },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    db.posReceiptLine.findMany({
      where: {
        receipt: {
          legalEntityId,
          status: "FISCALIZED",
          type: "SALE",
          createdAt: { gte: since, lt: todayStart },
        },
      },
      select: {
        productId: true,
        name: true,
        qtyMilli: true,
        receipt: { select: { createdAt: true } },
      },
    }),
    // Заказы: история по дате выдачи (dueAt) или создания. Заказы с выдачей сегодня и позже в историю не входят —
    // будущие учитываются отдельно как предзаказы, поэтому двойного учёта нет.
    db.orderLine.findMany({
      where: {
        order: {
          legalEntityId,
          deliverySimulation: false,
          status: { not: "CANCELLED" },
          OR: [
            { dueAt: { gte: since, lt: todayStart } },
            { dueAt: null, createdAt: { gte: since, lt: todayStart } },
          ],
        },
      },
      select: {
        productId: true,
        name: true,
        qtyMilli: true,
        order: { select: { createdAt: true, dueAt: true } },
      },
    }),
    db.stockItem.findMany({
      where: { productId: { not: null }, isArchived: false },
      select: { id: true, productId: true },
    }),
    db.orderLine.findMany({
      where: {
        order: {
          legalEntityId,
          deliverySimulation: false,
          status: { in: [...ACTIVE_ORDER_STATUSES] },
          dueAt: { gte: mskStart(targetDate), lt: mskStart(addDays(targetDate, 1)) },
        },
      },
      select: { productId: true, qtyMilli: true, orderId: true },
    }),
  ]);

  const warehouseIds = warehouses.map((w) => w.id);

  // Остатки готовой продукции по productId
  const stockItemIds = stockItems.map((s) => s.id);
  const stockByProduct = new Map<string, number>();
  const productByStockItem = new Map(stockItems.map((s) => [s.id, s.productId!]));
  if (stockItemIds.length > 0) {
    const sums = await db.stockMovement.groupBy({
      by: ["itemId"],
      where: { itemId: { in: stockItemIds } },
      _sum: { qtyMilli: true },
    });
    for (const s of sums) {
      const pid = productByStockItem.get(s.itemId);
      if (pid) {
        const qty = Math.max(0, Math.round(Number(s._sum.qtyMilli ?? 0) / 1000));
        stockByProduct.set(pid, (stockByProduct.get(pid) ?? 0) + qty);
      }
    }
  }

  // История продаж по дню недели целевой даты
  const salesByProductWeekday = new Map<string, Map<string, number>>();
  const sold14ByProduct = new Map<string, number>();
  const addSale = (productId: string | null, dateStr: string, qty: number) => {
    if (!productId || qty <= 0) return;
    if (dateStr >= from14) sold14ByProduct.set(productId, (sold14ByProduct.get(productId) ?? 0) + qty);
    if (weekdayMsk(dateStr) !== targetWeekday) return;
    let map = salesByProductWeekday.get(productId);
    if (!map) {
      map = new Map();
      salesByProductWeekday.set(productId, map);
    }
    map.set(dateStr, (map.get(dateStr) ?? 0) + qty);
  };

  for (const l of posLines) {
    addSale(l.productId, toMskDateStr(l.receipt.createdAt), l.qtyMilli / 1000);
  }
  for (const l of orderLines) {
    addSale(l.productId, toMskDateStr(l.order.dueAt ?? l.order.createdAt), l.qtyMilli / 1000);
  }

  // Предзаказы на целевую дату
  const preordersByProduct = new Map<string, number>();
  const preorderIdsByProduct = new Map<string, Set<string>>();
  for (const l of preorderLines) {
    if (!l.productId || l.qtyMilli <= 0) continue;
    preordersByProduct.set(l.productId, (preordersByProduct.get(l.productId) ?? 0) + l.qtyMilli / 1000);
    const set = preorderIdsByProduct.get(l.productId) ?? new Set<string>();
    set.add(l.orderId);
    preorderIdsByProduct.set(l.productId, set);
  }

  // Последняя версия техкарты по продукту
  const recipeByProduct = new Map<string, (typeof recipes)[number]>();
  for (const r of recipes) {
    if (r.productId && !recipeByProduct.has(r.productId)) {
      recipeByProduct.set(r.productId, r);
    }
  }

  // Остатки сырья по всем неархивным складам юрлица
  const rawOnHand = new Map<string, number>();
  if (warehouseIds.length) {
    const whSet = new Set(warehouseIds);
    const [outMoves, inTransfers] = await Promise.all([
      db.stockMovement.groupBy({ by: ["warehouseId", "itemId", "type"], where: { legalEntityId }, _sum: { qtyMilli: true } }),
      db.stockMovement.groupBy({ by: ["toWarehouseId", "itemId"], where: { legalEntityId, type: "TRANSFER" }, _sum: { qtyMilli: true } }),
    ]);
    for (const g of outMoves) {
      if (!whSet.has(g.warehouseId)) continue;
      rawOnHand.set(g.itemId, (rawOnHand.get(g.itemId) ?? 0) + movementSign(g.type) * (g._sum.qtyMilli ?? 0));
    }
    for (const g of inTransfers) {
      if (g.toWarehouseId && whSet.has(g.toWarehouseId)) rawOnHand.set(g.itemId, (rawOnHand.get(g.itemId) ?? 0) + (g._sum.qtyMilli ?? 0));
    }
  }

  // Списания готовой продукции за 14 дней (движения WRITE_OFF, включая проведённые акты списания)
  const writeoff14ByProduct = new Map<string, number>();
  if (stockItemIds.length) {
    const wo = await db.stockMovement.groupBy({
      by: ["itemId"],
      where: { legalEntityId, itemId: { in: stockItemIds }, type: "WRITE_OFF", date: { gte: parseDateOnly(from14), lt: parseDateOnly(today) } },
      _sum: { qtyMilli: true },
    });
    for (const g of wo) {
      const pid = productByStockItem.get(g.itemId);
      if (pid) writeoff14ByProduct.set(pid, (writeoff14ByProduct.get(pid) ?? 0) + Math.abs(g._sum.qtyMilli ?? 0) / 1000);
    }
  }

  // Партии со сроком годности в ближайшие 2 дня
  const expiryFrom = today;
  const expiryTo = addDays(today, 2);
  const expiryRows = await db.stockMovement.findMany({
    where: {
      legalEntityId,
      ...(warehouseIds.length ? { warehouseId: { in: warehouseIds } } : {}),
      type: { in: ["RECEIPT", "PRODUCTION_IN"] },
      expiryDate: { gte: parseDateOnly(expiryFrom), lte: parseDateOnly(expiryTo) },
    },
    select: { itemId: true, qtyMilli: true, expiryDate: true },
  });
  const expiryBatches: ExpiryBatch[] = expiryRows.map((e) => ({ itemId: e.itemId, qtyMilli: e.qtyMilli, expiryDate: toDateOnly(e.expiryDate)! }));
  const stockItemsByProduct = new Map<string, Set<string>>();
  for (const s of stockItems) {
    const set = stockItemsByProduct.get(s.productId!) ?? new Set<string>();
    set.add(s.id);
    stockItemsByProduct.set(s.productId!, set);
  }

  const includedProductIds = new Set<string>();
  const rows: {
    productId: string;
    productName: string;
    categoryName: string;
    recipeId: string | null;
    recipeName: string | null;
    yieldQty: number;
    weekdayAvg: number;
    samples: number;
    isBaseMinimum: boolean;
    onHand: number;
    recommendedQty: number;
    plannedQty: number;
    preordersQty: number;
    preordersCount: number;
    adjustedDemand: number;
    demandToCover: number;
    preordersDriveDemand: boolean;
    explanation: string;
    maxProducibleQty: number | null;
    limitingIngredient: IngredientCapacity["limitingIngredient"];
    ingredientConstraint: boolean;
    ingredientNote: string | null;
    expiringRawCount: number;
    expiringRawQtyMilli: number;
    expiringProductQty: number;
    writeoffRate: number;
    writeoffQty14d: number;
    soldQty14d: number;
    surplusRiskLevel: SurplusRisk["surplusRiskLevel"];
    surplusRiskNote: string;
    overPlanned: boolean;
  }[] = [];

  const productById = new Map(products.map((p) => [p.id, p]));

  const pushProduct = (pid: string, recipe: (typeof recipes)[number] | null) => {
    if (includedProductIds.has(pid)) return;
    const prod = productById.get(pid);
    if (!prod) return;
    includedProductIds.add(pid);

    const byDate = salesByProductWeekday.get(pid);
    const samples = byDate ? byDate.size : 0;
    const totalMatching = byDate ? Array.from(byDate.values()).reduce((a, b) => a + b, 0) : 0;
    const weekdayAvg = samples > 0 ? Math.round((totalMatching / samples) * 10) / 10 : 0;
    const isBaseMinimum = samples === 0 || weekdayAvg === 0;
    const baseDemand = isBaseMinimum ? BASE_MINIMUM_QTY : weekdayAvg;
    const onHand = stockByProduct.get(pid) ?? 0;
    const preordersQty = Math.round((preordersByProduct.get(pid) ?? 0) * 10) / 10;

    const demand = intelligenceDemand({
      historicalDemand: baseDemand,
      bufferPct,
      contextFactor: context.combinedFactor,
      preordersQty,
      onHand,
    });
    const recommendedQty = demand.recommendedQty;

    const capacity = ingredientCapacity(
      recipe ? { yieldQty: recipe.yieldQty, ingredients: recipe.ingredients.map((i) => ({ itemId: i.itemId, name: i.item.name, unit: i.item.unit, qtyMilli: i.qtyMilli })) } : null,
      rawOnHand,
      recommendedQty,
    );
    const rawIds = new Set(recipe?.ingredients.map((i) => i.itemId) ?? []);
    const expRaw = expiringWithin(expiryBatches, rawIds, expiryFrom, expiryTo);
    const expProd = expiringWithin(expiryBatches, stockItemsByProduct.get(pid) ?? new Set(), expiryFrom, expiryTo);

    const writeoffQty14d = Math.round((writeoff14ByProduct.get(pid) ?? 0) * 10) / 10;
    const soldQty14d = Math.round((sold14ByProduct.get(pid) ?? 0) * 10) / 10;
    const risk = surplusRisk({ writeoffQty14d, soldQty14d, plannedQty: recommendedQty, onHand, demandToCover: demand.demandToCover });

    rows.push({
      productId: prod.id,
      productName: prod.name,
      categoryName: prod.category?.name ?? "Выпечка",
      recipeId: recipe?.id ?? null,
      recipeName: recipe ? recipe.name + " v" + recipe.version : null,
      yieldQty: recipe?.yieldQty ?? 1,
      weekdayAvg,
      samples,
      isBaseMinimum,
      onHand,
      recommendedQty,
      plannedQty: recommendedQty,
      preordersQty,
      preordersCount: preorderIdsByProduct.get(pid)?.size ?? 0,
      adjustedDemand: demand.adjustedDemand,
      demandToCover: demand.demandToCover,
      preordersDriveDemand: demand.preordersDriveDemand,
      explanation: demand.explanation,
      maxProducibleQty: capacity.maxProducibleQty,
      limitingIngredient: capacity.limitingIngredient,
      ingredientConstraint: capacity.ingredientConstraint,
      ingredientNote: capacity.note,
      expiringRawCount: expRaw.count,
      expiringRawQtyMilli: expRaw.qtyMilli,
      expiringProductQty: Math.round(expProd.qtyMilli / 100) / 10,
      writeoffRate: risk.writeoffRate,
      writeoffQty14d,
      soldQty14d,
      surplusRiskLevel: risk.surplusRiskLevel,
      surplusRiskNote: risk.surplusRiskNote,
      overPlanned: risk.overPlanned,
    });
  };

  for (const r of recipes) {
    if (r.productId) pushProduct(r.productId, r);
  }
  for (const p of products) {
    if (rows.length >= 16) break;
    if (salesByProductWeekday.has(p.id) || preordersByProduct.has(p.id) || /хлеб|круассан|булочк|брецель|брот|слойн|пирог|багет|чиабат/i.test(p.name)) {
      pushProduct(p.id, recipeByProduct.get(p.id) ?? null);
    }
  }

  const existingTasksCount = await db.productionTask.count({
    where: { legalEntityId, date: parseDateOnly(targetDate) },
  });

  return {
    targetDate,
    weekdayLabel: WEEKDAY_LONG[targetWeekday],
    bufferPct,
    historyDays: 28,
    existingTasksCount,
    warehouses,
    defaultRecipeId: recipes[0]?.id ?? null,
    rows,
    contextFactors: context,
    weather: { available: weather.available, source: weather.source, coordsSource: weather.coordsSource, fetchedAt: weather.fetchedAt },
    formula: "recommendedQty = max(0, ceil(max(история × (1 + запас%) × погода × календарь, предзаказы на дату) − остаток))",
  };
}

export async function createBakeTasksFromPlan(
  ctx: AuthCtx,
  input: { date: string; warehouseId: string; items: { recipeId: string; plannedQty: number; productName: string }[] },
) {
  const legalEntityId = primaryLegalEntityId(ctx);
  const validItems = input.items.filter((i) => i.recipeId && i.plannedQty > 0);
  if (!validItems.length) throw new Error("Нет позиций с привязанной техкартой и планом > 0");
  const wh = await db.warehouse.findFirst({ where: { id: input.warehouseId, legalEntityId } });
  if (!wh) throw new Error("Выберите склад цеха");

  const date = parseDateOnly(input.date);
  const created = await db.$transaction(
    validItems.map((it) =>
      db.productionTask.create({
        data: {
          legalEntityId,
          warehouseId: wh.id,
          date,
          recipeId: it.recipeId,
          plannedQty: Math.round(it.plannedQty),
          status: "PLANNED",
          assigneeId: ctx.user.id,
          comment: `Умный план выпечки (${it.productName})`,
        },
      }),
    ),
  );
  return { createdCount: created.length, taskIds: created.map((t) => t.id) };
}
