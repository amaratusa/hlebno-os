import "server-only";
import { db } from "@/server/db";
import type { AuthCtx } from "@/server/auth/context";
import { addDays, parseDateOnly, todayMsk } from "@/lib/dates";
import { WEEKDAY_LONG, weekdayMsk } from "@/lib/calc/forecast";
import { primaryLegalEntityId } from "./api-auth";

const BASE_MINIMUM_QTY = 10;

function toMskDateStr(d: Date): string {
  const msk = new Date(d.getTime() + 3 * 3600 * 1000);
  return msk.toISOString().slice(0, 10);
}

export async function getSmartBakePlan(ctx: AuthCtx, opts?: { date?: string; bufferPct?: number }) {
  const legalEntityId = primaryLegalEntityId(ctx);
  const today = todayMsk();
  const targetDate = opts?.date && /^\d{4}-\d{2}-\d{2}$/.test(opts.date) ? opts.date : addDays(today, 1);
  const bufferPct = Number.isFinite(opts?.bufferPct) ? Math.max(0, Math.min(100, Number(opts?.bufferPct))) : 10;
  const targetWeekday = weekdayMsk(targetDate);
  const fromDateStr = addDays(today, -28);
  const since = new Date(`${fromDateStr}T00:00:00+03:00`);

  const [recipes, products, warehouses, posLines, orderLines, stockItems] = await Promise.all([
    db.recipe.findMany({
      orderBy: [{ name: "asc" }, { version: "desc" }],
      select: { id: true, name: true, version: true, yieldQty: true, productId: true },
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
          createdAt: { gte: since },
        },
      },
      select: {
        productId: true,
        name: true,
        qtyMilli: true,
        receipt: { select: { createdAt: true } },
      },
    }),
    db.orderLine.findMany({
      where: {
        order: {
          legalEntityId,
          deliverySimulation: false,
          status: { not: "CANCELLED" },
          createdAt: { gte: since },
        },
      },
      select: {
        productId: true,
        name: true,
        qtyMilli: true,
        order: { select: { createdAt: true } },
      },
    }),
    db.stockItem.findMany({
      where: { productId: { not: null }, isArchived: false },
      select: { id: true, productId: true },
    }),
  ]);

  // Calculate on-hand stock per productId from StockMovement
  const stockItemIds = stockItems.map((s) => s.id);
  const stockByProduct = new Map<string, number>();
  if (stockItemIds.length > 0) {
    const sums = await db.stockMovement.groupBy({
      by: ["itemId"],
      where: { itemId: { in: stockItemIds } },
      _sum: { qtyMilli: true },
    });
    const itemToProduct = new Map(stockItems.map((s) => [s.id, s.productId!]));
    for (const s of sums) {
      const pid = itemToProduct.get(s.itemId);
      if (pid) {
        const qty = Math.max(0, Math.round(Number(s._sum.qtyMilli ?? 0) / 1000));
        stockByProduct.set(pid, (stockByProduct.get(pid) ?? 0) + qty);
      }
    }
  }

  // Group sales by productId -> date -> qty (only matching targetWeekday!)
  const salesByProductWeekday = new Map<string, Map<string, number>>();
  const addSale = (productId: string | null, dateStr: string, qty: number) => {
    if (!productId || qty <= 0) return;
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
    addSale(l.productId, toMskDateStr(l.order.createdAt), l.qtyMilli / 1000);
  }

  // Map latest recipe per productId
  const recipeByProduct = new Map<string, (typeof recipes)[number]>();
  for (const r of recipes) {
    if (r.productId && !recipeByProduct.has(r.productId)) {
      recipeByProduct.set(r.productId, r);
    }
  }

  // Build rows: prioritize products with recipes first, then bakery products with sales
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
    const recommendedQty = Math.max(0, Math.ceil(baseDemand * (1 + bufferPct / 100) - onHand));

    rows.push({
      productId: prod.id,
      productName: prod.name,
      categoryName: prod.category?.name ?? "Выпечка",
      recipeId: recipe?.id ?? null,
      recipeName: recipe ? `${recipe.name} v${recipe.version}` : null,
      yieldQty: recipe?.yieldQty ?? 1,
      weekdayAvg,
      samples,
      isBaseMinimum,
      onHand,
      recommendedQty,
      plannedQty: recommendedQty,
    });
  };

  for (const r of recipes) {
    if (r.productId) pushProduct(r.productId, r);
  }
  for (const p of products) {
    if (rows.length >= 16) break;
    if (salesByProductWeekday.has(p.id) || /хлеб|круассан|булочк|брецель|брот|слойн|пирог|багет|чиабат/i.test(p.name)) {
      pushProduct(p.id, recipeByProduct.get(p.id) ?? null);
    }
  }

  // Existing tasks already scheduled for targetDate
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
