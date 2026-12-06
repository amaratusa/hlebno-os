import { createHash } from "node:crypto";
import { db } from "@/server/db";
import { assertOutlet } from "@/server/auth/outlet-scope";
import type { AuthCtx } from "@/server/auth/context";
import { badRequest, conflict, notFound } from "@/server/errors";
import { orderSchema } from "@/lib/schemas-ops";
import { createSiteOrder } from "@/server/services/ops/commerce";

export const ENTITY = "storefront-sandbox-entity";
export const OUTLET = "storefront-sandbox-pickup";
export const BREADS = ["roggenmischbrot", "bauernbrot", "dinkelbrot"] as const;
export function sandboxEnabled() {
  return process.env.HLEBNO_STOREFRONT_SANDBOX === "1";
}
async function source(ctx: AuthCtx) {
  if (!sandboxEnabled()) throw notFound();
  await assertOutlet(ctx, OUTLET, ENTITY);
  const outlet = await db.outlet.findFirst({where: {id: OUTLET, legalEntityId: ENTITY, status: "OPEN"}});
  if (!outlet) throw notFound("Тестовая точка не настроена");
  const rows = await db.product.findMany({
    where: {prevSku: {in: BREADS.map(id => "SITE-DEMO-" + id)}, isActive: true, showOnSite: true, outletIds: {has: OUTLET}, isWeighted: false, priceKop: {not: null}},
    select: {id: true, prevSku: true, name: true, priceKop: true},
  });
  return {
    outlet: outlet.name,
    products: rows.map(row => ({id: row.id, key: row.prevSku!.slice(10), name: row.name, priceKop: Number(row.priceKop)})),
  };
}
export async function sandboxCatalogue(ctx: AuthCtx) {
  const {outlet, products} = await source(ctx);
  return {outlet, products: products.map(({key, name, priceKop}) => ({key, name, priceKop}))};
}
export async function sandboxSubmit(ctx: AuthCtx, key: string, items: {key: string; qty: number; unitPriceKop: number}[]) {
  const {products} = await source(ctx);
  const externalId = "storefront-test:" + createHash("sha256").update(ctx.user.id + ":" + key).digest("hex");
  if (new Set(items.map(i => i.key)).size !== items.length) throw badRequest("В корзине повторяются позиции");
  const lines = items.map(item => {
    const p = products.find(row => row.key === item.key);
    if (!p) throw badRequest("Товар не входит в тестовый ассортимент");
    if (p.priceKop !== item.unitPriceKop) throw conflict("Цена изменилась. Обновите страницу.");
    return {productId: p.id, name: p.name, qtyMilli: item.qty * 1000, priceKop: p.priceKop};
  });
  const input = orderSchema.parse({legalEntityId: ENTITY, outletId: OUTLET, isDelivery: false,
    paymentStatus: "UNPAID", comment: "ТЕСТ · заказ с витрины, без списаний и оплаты", lines});
  try {
    await createSiteOrder({...input, externalId});
  } catch (err) {
    // Concurrent retries may race the existing unique external identifier.
    if (!(typeof err === "object" && err && "code" in err && err.code === "P2002")) throw err;
  }
  const order = await db.order.findFirst({where: {externalId, outletId:OUTLET, legalEntityId:ENTITY, source:"SITE"},
    select: {id:true, number:true, status:true, totalKop:true, lines: {select:{productId:true, qtyMilli:true, priceKop:true}}}});
  if (!order) throw notFound("Заказ не записан");
  if (order.lines.length !== lines.length || !lines.every(line => order.lines.some(r => r.productId === line.productId && r.qtyMilli === line.qtyMilli && Number(r.priceKop) === line.priceKop))) {
    throw conflict("Этот номер отправки уже использован для другой корзины.");
  }
  return {id:order.id, number:order.number, status:order.status, totalKop:Number(order.totalKop)};
}
