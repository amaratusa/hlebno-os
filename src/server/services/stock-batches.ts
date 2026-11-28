import { db } from "../db";
import { addDays, parseDateOnly, toDateOnly } from "@/lib/dates";
import { deriveLayers, daysBetween, fefoAllocate, type BatchMovement, type Layer } from "@/lib/calc/expiry";
import type { Prisma } from "@/generated/prisma/client";

type Client = Prisma.TransactionClient | typeof db;

/** Партии (по срокам годности) и остаток склада по позициям: считаются из движений, расход — по FEFO. */
export async function batchLayers(client: Client, warehouseId: string, itemIds: string[]): Promise<Map<string, { layers: Layer[]; onHandMilli: number }>> {
  const out = new Map<string, { layers: Layer[]; onHandMilli: number }>();
  if (!itemIds.length) return out;
  const rows = await client.stockMovement.groupBy({
    by: ["itemId", "type", "warehouseId", "toWarehouseId", "expiryDate", "batchCode"],
    where: { itemId: { in: itemIds }, OR: [{ warehouseId }, { toWarehouseId: warehouseId }] },
    _sum: { qtyMilli: true },
  });
  const byItem = new Map<string, BatchMovement[]>();
  for (const r of rows) {
    const list = byItem.get(r.itemId) ?? [];
    list.push({ type: r.type, warehouseId: r.warehouseId, toWarehouseId: r.toWarehouseId, qtyMilli: r._sum.qtyMilli ?? 0, expiryDate: r.expiryDate ? toDateOnly(r.expiryDate) : null, batchCode: r.batchCode });
    byItem.set(r.itemId, list);
  }
  for (const id of itemIds) out.set(id, deriveLayers(byItem.get(id) ?? [], warehouseId));
  return out;
}

/** Средние продажи в день по позициям: движения продаж за последние 14 дней (без сегодняшнего), но не меньше 3 дней наблюдения. */
export async function salesVelocity(client: Client, warehouseId: string, itemIds: string[], today: string): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!itemIds.length) return out;
  const from = parseDateOnly(addDays(today, -14)), to = parseDateOnly(today);
  const [sold, first] = await Promise.all([
    client.stockMovement.groupBy({
      by: ["itemId"],
      where: { warehouseId, itemId: { in: itemIds }, type: { in: ["ISSUE", "SALE_CONSUMPTION"] }, date: { gte: from, lt: to }, OR: [{ posReceiptId: { not: null } }, { reason: { startsWith: "Продажа" } }] },
      _sum: { qtyMilli: true },
    }),
    client.stockMovement.groupBy({ by: ["itemId"], where: { warehouseId, itemId: { in: itemIds } }, _min: { date: true } }),
  ]);
  const firstDate = new Map(first.map((f) => [f.itemId, f._min.date ? toDateOnly(f._min.date) : today]));
  for (const s of sold) {
    const days = Math.min(14, Math.max(3, daysBetween(firstDate.get(s.itemId) ?? today, today)));
    out.set(s.itemId, (s._sum.qtyMilli ?? 0) / 1000 / days);
  }
  return out;
}

/**
 * Расход со склада по FEFO: движение получает номер партии и срок годности той партии, из которой взято.
 * Если расход ложится на несколько партий — несколько строк. Без партий со сроком — одна строка, как раньше.
 */
export async function createFefoMovements(tx: Prisma.TransactionClient, data: Omit<Prisma.StockMovementUncheckedCreateInput, "qtyMilli" | "batchCode" | "expiryDate">, qtyMilli: number) {
  const layers = (await batchLayers(tx, data.warehouseId, [data.itemId])).get(data.itemId)?.layers ?? [];
  const pieces = fefoAllocate(layers, qtyMilli);
  if (!pieces.some((p) => p.expiry)) return [await tx.stockMovement.create({ data: { ...data, qtyMilli } })];
  const created = [];
  for (const p of pieces) {
    created.push(await tx.stockMovement.create({ data: { ...data, qtyMilli: p.qtyMilli, batchCode: p.batch, expiryDate: p.expiry ? parseDateOnly(p.expiry) : null } }));
  }
  return created;
}
