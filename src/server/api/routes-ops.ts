import { z } from "zod";

const kdsStatusSchema = z.object({ status: z.enum(["IN_PRODUCTION", "READY"]) });
import { defineRoute as r, type RouteDef } from "./router";
import * as O from "@/lib/schemas-ops";
import { createResource, deleteResource, getResource, listResource, updateResource, type ResourceDef } from "../services/resource";
import * as stock from "../services/ops/stock";
import * as saleConsumption from "../services/sale-consumption";
import * as writeoffs from "../services/ops/writeoffs";
import * as purch from "../services/ops/purchasing";
import { notifyNewPurchaseApprovers } from "../telegram/service";
import { telegramConfig } from "../telegram/config";
import { importRecipes } from "../services/ops/recipe-import";
import { RECIPE_IMPORT_BYTES } from "../services/ops/recipe-xlsx";
import * as rec from "../services/ops/recipes";
import * as prod from "../services/ops/production";
import * as cat from "../services/ops/catalog";
import * as sku from "../services/ops/sku";
import * as sales from "../services/ops/sales";
import * as modifiers from "../services/modifiers";
import * as com from "../services/ops/commerce";
import * as deliv from "../services/ops/delivery-ops";
import * as kds from "../services/ops/kds";
import * as ppl from "../services/ops/people";
import * as plan from "../services/ops/plan";
import * as ai from "../services/ops/ai";
import * as aiTools from "../services/ops/ai-tools";
import { assertPerm } from "../auth/context";
import * as an from "../services/ops/analytics";
import * as onb from "../services/ops/onboarding";
import * as ins from "../services/ops/insights";
import * as exch from "../services/ops/exchange";
import * as settings from "../services/settings";
import * as integ from "../integrations";
import { fileResponse, toPdf, toXlsx } from "../export";
import { badRequest, unauthorized } from "../errors";
import { addDays, todayMsk } from "@/lib/dates";
import { timingSafeEqual } from "node:crypto";
import { db } from "../db";

const dateQ = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional();
const period = z.object({ from: dateQ, to: dateQ, outletId: z.string().max(40).optional() });

/** CRUD-маршруты для декларативного ресурса. */
function crud(def: ResourceDef, tag: string): RouteDef[] {
  const p = `/${def.key}`;
  return [
    r({ method: "GET", path: p, tag, summary: `${def.label}: список`, handler: ({ ctx }) => listResource(ctx, def) }),
    r({ method: "POST", path: p, tag, summary: `${def.label}: создать`, created: true, handler: ({ ctx, body }) => createResource(ctx, def, (body ?? {}) as Record<string, unknown>) }),
    r({ method: "GET", path: `${p}/:id`, tag, summary: `${def.label}: карточка`, handler: ({ ctx, params }) => getResource(ctx, def, params.id) }),
    r({ method: "PATCH", path: `${p}/:id`, tag, summary: `${def.label}: изменить`, patch: true, handler: ({ ctx, params, body }) => updateResource(ctx, def, params.id, body as Record<string, unknown>) }),
    r({ method: "DELETE", path: `${p}/:id`, tag, summary: `${def.label}: удалить`, handler: ({ ctx, params }) => deleteResource(ctx, def, params.id) }),
  ];
}

/** Ключ сайта: сравнение за постоянное время. */
function assertSiteKey(req: Request) {
  const key = process.env.SITE_API_KEY;
  const got = req.headers.get("x-api-key") ?? "";
  if (!key || key.length < 24) throw unauthorized("API сайта не настроено: задайте SITE_API_KEY");
  const a = Buffer.from(key), b = Buffer.from(got);
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw unauthorized("Неверный ключ API");
}

const siteOrderSchema = O.orderBase.extend({
  legalEntityId: z.string().max(40).optional(),
  externalId: z.string().trim().min(1).max(100),
  customer: z.object({ name: z.string().trim().min(1).max(200), phone: z.string().trim().max(30).nullish(), email: z.string().trim().email().nullish(), pdConsent: z.boolean() }).optional(),
}).superRefine(O.orderRefine);

export const opsRoutes: RouteDef[] = [
  // ── Ассортимент ──
  r({ method: "GET", path: "/products", tag: "Assortment", summary: "Товары с себестоимостью и маржой", handler: ({ ctx }) => cat.listProducts(ctx) }),
  ...crud(cat.productDef, "Assortment").filter((x) => !(x.method === "GET" && x.path === "/products")),
  r({ method: "GET", path: "/modifier-groups", tag: "Assortment", summary: "Группы модификаторов с вариантами", handler: ({ ctx }) => modifiers.listModifierGroups(ctx) }),
  r({ method: "POST", path: "/modifier-groups", tag: "Assortment", summary: "Группа модификаторов: создать", created: true, body: O.modifierGroupSchema, handler: ({ ctx, body }) => modifiers.saveModifierGroup(ctx, null, body) }),
  r({ method: "PATCH", path: "/modifier-groups/:id", tag: "Assortment", summary: "Группа модификаторов: изменить", body: O.modifierGroupSchema, handler: ({ ctx, params, body }) => modifiers.saveModifierGroup(ctx, params.id, body) }),
  r({ method: "DELETE", path: "/modifier-groups/:id", tag: "Assortment", summary: "Группа модификаторов: удалить", handler: ({ ctx, params }) => modifiers.deleteModifierGroup(ctx, params.id) }),
  r({ method: "POST", path: "/products/:id/reassign-sku", tag: "Assortment", summary: "Переприсвоить артикул по текущей категории (прежний сохраняется)", handler: ({ ctx, params }) => sku.reassignSku(ctx, params.id) }),
  r({ method: "POST", path: "/products/:id/stock-item", tag: "Assortment", summary: "Создать складскую позицию готовой продукции", handler: ({ ctx, params }) => cat.linkProductStock(ctx, params.id) }),
  ...crud(cat.productCategoryDef, "Assortment"),
  r({ method: "POST", path: "/import/:kind", tag: "Assortment", summary: "Импорт товаров или номенклатуры (multipart: file, commit)", multipart: true, handler: async ({ ctx, req, params }) => {
    if (params.kind !== "products" && params.kind !== "stock-items") throw badRequest("Неизвестный тип импорта");
    return exch.importCatalog(ctx, params.kind, await req.formData());
  } }),

  // ── Склад ──
  ...crud(stock.warehouseDef, "Warehouse"),
  ...crud(stock.stockItemDef, "Warehouse"),
  r({ method: "GET", path: "/stock", tag: "Warehouse", summary: "Остатки, стоимость, сроки годности", handler: ({ ctx }) => stock.stockOverview(ctx) }),
  r({ method: "GET", path: "/stock/movements", tag: "Warehouse", summary: "Движения (itemId, warehouseId, type)", handler: ({ ctx, query }) => stock.listMovements(ctx, query) }),
  r({ method: "GET", path: "/stock/consumption", tag: "Warehouse", summary: "Расход сырья по продажам за день (date, outletId)", handler: ({ ctx, query }) => saleConsumption.dayConsumption(ctx, { date: query.get("date") || todayMsk(), outletId: query.get("outletId") }) }),
  r({ method: "POST", path: "/stock/movements", tag: "Warehouse", summary: "Приход, расход, перемещение, списание, корректировка", created: true, body: O.movementSchema, handler: ({ ctx, body }) => stock.createMovement(ctx, body) }),
  r({ method: "DELETE", path: "/stock/movements/:id", tag: "Warehouse", summary: "Отменить ручное движение", handler: ({ ctx, params }) => stock.deleteMovement(ctx, params.id) }),
  r({ method: "GET", path: "/stock-items/:id/prices", tag: "Warehouse", summary: "История цен закупки", handler: ({ ctx, params }) => stock.priceHistory(ctx, params.id) }),
  r({ method: "GET", path: "/stocktakes", tag: "Warehouse", summary: "Инвентаризации", handler: ({ ctx }) => stock.listStocktakes(ctx) }),
  r({ method: "POST", path: "/stocktakes", tag: "Warehouse", summary: "Начать инвентаризацию", created: true, body: O.stocktakeCreateSchema, handler: ({ ctx, body }) => stock.createStocktake(ctx, body) }),
  r({ method: "GET", path: "/stocktakes/:id", tag: "Warehouse", summary: "Инвентаризация", handler: ({ ctx, params }) => stock.getStocktake(ctx, params.id) }),
  r({ method: "PATCH", path: "/stocktakes/:id", tag: "Warehouse", summary: "Сохранить подсчёт", body: O.stocktakeCountSchema, handler: ({ ctx, params, body }) => stock.saveStocktakeCounts(ctx, params.id, body) }),
  r({ method: "POST", path: "/stocktakes/:id/post", tag: "Warehouse", summary: "Провести инвентаризацию", handler: ({ ctx, params }) => stock.postStocktake(ctx, params.id) }),
  r({ method: "DELETE", path: "/stocktakes/:id", tag: "Warehouse", summary: "Удалить черновик инвентаризации", handler: ({ ctx, params }) => stock.deleteStocktake(ctx, params.id) }),
  r({ method: "GET", path: "/write-off-acts", tag: "Warehouse", summary: "Акты списания", handler: ({ ctx, query }) => writeoffs.listWriteOffActs(ctx, query) }),
  r({ method: "GET", path: "/write-off-acts/showcase", tag: "Warehouse", summary: "Остаток витрины для списания", handler: ({ ctx, query }) => writeoffs.showcaseStock(ctx, query.get("warehouseId") ?? undefined, query.get("outletId") ?? undefined) }),
  r({ method: "POST", path: "/write-off-acts/from-showcase", tag: "Warehouse", summary: "Черновик акта по остатку витрины", created: true, body: O.writeOffShowcaseSchema, handler: ({ ctx, body }) => writeoffs.createFromShowcase(ctx, body) }),
  r({ method: "POST", path: "/write-off-acts", tag: "Warehouse", summary: "Создать акт списания", created: true, body: O.writeOffActSchema, handler: ({ ctx, body }) => writeoffs.createWriteOffAct(ctx, body) }),
  r({ method: "GET", path: "/write-off-acts/:id", tag: "Warehouse", summary: "Акт списания", handler: ({ ctx, params }) => writeoffs.getWriteOffAct(ctx, params.id) }),
  r({ method: "PATCH", path: "/write-off-acts/:id", tag: "Warehouse", summary: "Изменить черновик акта", body: O.writeOffActPatchSchema, handler: ({ ctx, params, body }) => writeoffs.updateWriteOffAct(ctx, params.id, body) }),
  r({ method: "POST", path: "/write-off-acts/:id/post", tag: "Warehouse", summary: "Провести акт списания", handler: ({ ctx, params }) => writeoffs.postWriteOffAct(ctx, params.id) }),
  r({ method: "POST", path: "/write-off-acts/:id/cancel", tag: "Warehouse", summary: "Отменить проведённый акт (вернуть остаток)", body: O.writeOffCancelSchema, handler: ({ ctx, params, body }) => writeoffs.cancelWriteOffAct(ctx, params.id, body.reason) }),
  r({ method: "DELETE", path: "/write-off-acts/:id", tag: "Warehouse", summary: "Удалить черновик акта", handler: ({ ctx, params }) => writeoffs.deleteWriteOffAct(ctx, params.id) }),
  r({ method: "GET", path: "/write-off-acts/:id/export", tag: "Warehouse", summary: "Экспорт акта в Excel или PDF (?format=xlsx|pdf)", handler: async ({ ctx, params, query }) => {
    const format = query.get("format") === "pdf" ? "pdf" : "xlsx";
    const { doc, act } = await writeoffs.writeOffPrintData(ctx, params.id);
    return fileResponse(format === "pdf" ? await toPdf(doc) : await toXlsx(doc), `akt-spisaniya-${act.number}`, format);
  } }),

  // ── Закупки ──
  r({ method: "GET", path: "/purchase-orders", tag: "Purchasing", summary: "Заявки поставщикам", handler: ({ ctx }) => purch.listPurchaseOrders(ctx) }),
  r({ method: "GET", path: "/purchase-orders/recommendations", tag: "Purchasing", summary: "Рекомендации к закупке (days)", handler: ({ ctx, query }) => purch.purchaseRecommendations(ctx, Math.min(60, Math.max(1, Number(query.get("days") ?? 7) || 7))) }),
  r({
    method: "POST", path: "/purchase-orders", tag: "Purchasing", summary: "Создать заявку (черновик) и уведомить согласующих", created: true, body: O.purchaseOrderSchema,
    handler: async ({ ctx, body, afterResponse }) => {
      const order = await purch.createPurchaseOrder(ctx, body);
      if (telegramConfig()) {
        const notify = () => notifyNewPurchaseApprovers(ctx, order.id).catch(() => {
          // Статус создания не зависит от Telegram; не выводим исключение, которое может содержать секреты.
          console.warn("[telegram] Не удалось обработать уведомления о новой закупке");
        });
        if (afterResponse) {
          try { afterResponse(notify); }
          catch { await notify(); } // Если среда не поддерживает фоновые задачи, не теряем уведомление.
        } else await notify(); // Тестовый диспетчер без жизненного цикла Next.
      }
      return order;
    },
  }),
  r({ method: "GET", path: "/purchase-orders/:id", tag: "Purchasing", summary: "Заявка", handler: ({ ctx, params }) => purch.getPurchaseOrder(ctx, params.id) }),
  r({ method: "PATCH", path: "/purchase-orders/:id", tag: "Purchasing", summary: "Изменить черновик заявки", body: O.purchaseOrderSchema, handler: ({ ctx, params, body }) => purch.updatePurchaseOrder(ctx, params.id, body) }),
  r({ method: "DELETE", path: "/purchase-orders/:id", tag: "Purchasing", summary: "Удалить черновик заявки", handler: ({ ctx, params }) => purch.deletePurchaseOrder(ctx, params.id) }),
  r({ method: "POST", path: "/purchase-orders/:id/receive", tag: "Purchasing", summary: "Приёмка по заявке", body: O.receiveSchema, handler: ({ ctx, params, body }) => purch.receivePurchaseOrder(ctx, params.id, body) }),
  r({ method: "POST", path: "/purchase-orders/:id/:action", tag: "Purchasing", summary: "approve | send | cancel | reopen", handler: ({ ctx, params }) => purch.transitionPurchaseOrder(ctx, params.id, params.action) }),

  // ── Технологические карты ──
  r({ method: "POST", path: "/recipes/import", tag: "Recipes", summary: "Предпросмотр и импорт техкарт из Excel в черновики", multipart: true, maxBodyBytes: RECIPE_IMPORT_BYTES + 65536, handler: ({ ctx, req }) => importRecipes(ctx, req) }),
  r({ method: "GET", path: "/recipes", tag: "Recipes", summary: "Техкарты с расчётом себестоимости", handler: ({ ctx }) => rec.listRecipes(ctx) }),
  r({ method: "GET", path: "/recipe-options", tag: "Recipes", summary: "Список техкарт для планирования (без себестоимости)", handler: ({ ctx }) => rec.listRecipeOptions(ctx) }),
  r({ method: "POST", path: "/recipes", tag: "Recipes", summary: "Создать техкарту", created: true, body: O.recipeSchema, handler: ({ ctx, body }) => rec.createRecipe(ctx, body) }),
  r({ method: "GET", path: "/recipes/:id", tag: "Recipes", summary: "Техкарта, калькулятор, версии, партии", handler: ({ ctx, params }) => rec.getRecipe(ctx, params.id) }),
  r({ method: "PATCH", path: "/recipes/:id", tag: "Recipes", summary: "Изменить техкарту", body: O.recipeSchema, handler: ({ ctx, params, body }) => rec.updateRecipe(ctx, params.id, body) }),
  r({ method: "DELETE", path: "/recipes/:id", tag: "Recipes", summary: "Удалить техкарту без заданий", handler: ({ ctx, params }) => rec.deleteRecipe(ctx, params.id) }),
  r({ method: "POST", path: "/recipes/:id/versions", tag: "Recipes", summary: "Новая версия техкарты", created: true, handler: ({ ctx, params }) => rec.newRecipeVersion(ctx, params.id) }),

  // ── Производство ──
  r({ method: "GET", path: "/production", tag: "Production", summary: "Производственные задания (from, to)", handler: ({ ctx, query }) => prod.listProduction(ctx, period.parse(Object.fromEntries(query))) }),
  r({ method: "GET", path: "/production/needs", tag: "Production", summary: "Потребность в сырье на период", handler: ({ ctx, query }) => {
    const q = period.parse(Object.fromEntries(query));
    return prod.productionNeeds(ctx, { from: q.from ?? todayMsk(), to: q.to ?? addDays(todayMsk(), 6) });
  } }),
  r({ method: "POST", path: "/production", tag: "Production", summary: "Запланировать задание", created: true, body: O.productionTaskSchema, handler: ({ ctx, body }) => prod.createProductionTask(ctx, body) }),
  r({ method: "PATCH", path: "/production/:id", tag: "Production", summary: "Изменить задание", body: O.productionTaskSchema, handler: ({ ctx, params, body }) => prod.updateProductionTask(ctx, params.id, body) }),
  r({ method: "DELETE", path: "/production/:id", tag: "Production", summary: "Удалить задание", handler: ({ ctx, params }) => prod.deleteProductionTask(ctx, params.id) }),
  r({ method: "POST", path: "/production/:id/status", tag: "Production", summary: "Начать, отменить, вернуть в план", body: z.object({ status: z.enum(["IN_PROGRESS", "CANCELLED", "PLANNED"]) }), handler: ({ ctx, params, body }) => prod.setProductionStatus(ctx, params.id, body.status) }),
  r({ method: "POST", path: "/production/:id/complete", tag: "Production", summary: "Выпуск: факт, брак, списание сырья", body: O.productionCompleteSchema, handler: ({ ctx, params, body }) => prod.completeProductionTask(ctx, params.id, body) }),

  // ── Продажи ──
  r({ method: "GET", path: "/sales", tag: "Sales", summary: "Чеки за период", handler: ({ ctx, query }) => sales.listSales(ctx, period.parse(Object.fromEntries(query))) }),
  r({ method: "GET", path: "/sales/analytics", tag: "Sales", summary: "Аналитика продаж", handler: ({ ctx, query }) => sales.salesAnalytics(ctx, period.parse(Object.fromEntries(query))) }),
  r({ method: "GET", path: "/sales/modifiers", tag: "Sales", summary: "Продажи по модификаторам", handler: ({ ctx, query }) => modifiers.modifierSales(ctx, period.parse(Object.fromEntries(query))) }),
  r({ method: "POST", path: "/sales", tag: "Sales", summary: "Внести продажу вручную", created: true, body: O.saleSchema, handler: ({ ctx, body }) => sales.createSale(ctx, body) }),
  r({ method: "DELETE", path: "/sales/:id", tag: "Sales", summary: "Удалить продажу", handler: ({ ctx, params }) => sales.deleteSale(ctx, params.id) }),
  r({ method: "POST", path: "/sales/import", tag: "Sales", summary: "Импорт отчёта кассы (multipart: file, outletId, commit)", multipart: true, handler: async ({ ctx, req }) => sales.importSales(ctx, await req.formData()) }),

  // ── Заказы и доставка ──
  r({ method: "GET", path: "/orders", tag: "Orders", summary: "Заказы", handler: ({ ctx }) => com.listOrders(ctx) }),
  r({ method: "POST", path: "/orders", tag: "Orders", summary: "Создать заказ", created: true, body: O.orderSchema, handler: ({ ctx, body }) => com.createOrder(ctx, body) }),
  r({ method: "GET", path: "/orders/kitchen", tag: "Orders", summary: "Открытые заказы кухни", handler: ({ ctx }) => deliv.kitchenInbox(ctx) }),
  r({ method: "GET", path: "/kds", tag: "Kitchen", summary: "Экран кухни (KDS): открытые заказы (?scope=kitchen|all)", handler: ({ ctx, query }) => kds.listKdsOrders(ctx, query.get("scope") === "all" ? "all" : "kitchen") }),
  r({ method: "PATCH", path: "/kds/:id/status", tag: "Kitchen", summary: "Экран кухни (KDS): «Готовлю» / «Готово» / вернуть в работу", body: kdsStatusSchema, handler: ({ ctx, params, body }) => kds.setKdsStatus(ctx, params.id, body.status) }),
  r({ method: "GET", path: "/orders/:id", tag: "Orders", summary: "Заказ", handler: ({ ctx, params }) => com.getOrder(ctx, params.id) }),
  r({ method: "PATCH", path: "/orders/:id", tag: "Orders", summary: "Изменить заказ", body: O.orderSchema, handler: ({ ctx, params, body }) => com.updateOrder(ctx, params.id, body) }),
  r({ method: "DELETE", path: "/orders/:id", tag: "Orders", summary: "Удалить новый/отменённый заказ", handler: ({ ctx, params }) => com.deleteOrder(ctx, params.id) }),
  r({ method: "POST", path: "/orders/:id/status", tag: "Orders", summary: "Сменить статус заказа", body: O.orderStatusSchema, handler: ({ ctx, params, body }) => com.setOrderStatus(ctx, params.id, body.status, body.reason) }),
  r({ method: "GET", path: "/deliveries", tag: "Delivery", summary: "Доставки (курьер видит свои)", handler: ({ ctx }) => com.listDeliveries(ctx) }),
  r({ method: "PATCH", path: "/deliveries/:id", tag: "Delivery", summary: "Назначить курьера, сменить статус", body: O.deliveryUpdateSchema, handler: ({ ctx, params, body }) => com.updateDelivery(ctx, params.id, body) }),
  r({ method: "GET", path: "/courier/cabinet", tag: "Delivery", summary: "Кабинет курьера: смена, доступные и активные заказы", handler: ({ ctx }) => deliv.getCabinet(ctx) }),
  r({ method: "GET", path: "/courier/available", tag: "Delivery", summary: "Готовые заказы, которые можно взять", handler: ({ ctx, query }) => deliv.listAvailable(ctx, query.get("outletId")) }),
  r({ method: "POST", path: "/courier/shift/open", tag: "Delivery", summary: "Открыть смену курьера", created: true, body: z.object({ outletId: z.string().min(1) }), handler: ({ ctx, body }) => deliv.openShift(ctx, body.outletId) }),
  r({ method: "POST", path: "/courier/shift/close", tag: "Delivery", summary: "Закрыть смену курьера", handler: ({ ctx }) => deliv.closeShift(ctx) }),
  r({ method: "POST", path: "/deliveries/:id/claim", tag: "Delivery", summary: "Курьер берёт готовый заказ", handler: ({ ctx, params }) => deliv.claimDelivery(ctx, params.id) }),
  r({ method: "POST", path: "/courier/location", tag: "Delivery", summary: "Координаты курьера, пока приложение на экране", body: z.object({ lat: z.number(), lng: z.number(), deliveryId: z.string().min(1) }), handler: ({ ctx, body }) => deliv.pingLocation(ctx, body) }),
  r({ method: "POST", path: "/deliveries/:id/cash", tag: "Delivery", summary: "Подтвердить наложенный платёж", body: z.object({ collectedKop: z.number().int() }), handler: ({ ctx, params, body }) => deliv.collectCash(ctx, params.id, body.collectedKop) }),
  r({ method: "POST", path: "/deliveries/:id/tip", tag: "Delivery", summary: "Подтвердить уже полученные чаевые по доставке", body: z.object({ tipKop: z.number().int().min(1).max(10_000_000), confirmed: z.literal(true) }), handler: ({ ctx, params, body }) => deliv.setTip(ctx, params.id, body) }),
  r({ method: "POST", path: "/deliveries/:id/photos", tag: "Delivery", summary: "Фотоотчёт доставки (multipart: file)", multipart: true, created: true, handler: async ({ ctx, params, req }) => {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw badRequest("Приложите фото");
    return deliv.addPhoto(ctx, params.id, file);
  } }),
  r({ method: "GET", path: "/delivery-photos/:id", tag: "Delivery", summary: "Файл фотоотчёта", handler: async ({ ctx, params }) => {
    const { buf, mimeType, fileName } = await deliv.readPhoto(ctx, params.id);
    return new Response(new Uint8Array(buf), { headers: { "Content-Type": mimeType, "Content-Disposition": `inline; filename="${fileName}"`, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" } });
  } }),
  r({ method: "GET", path: "/delivery/pay-settings", tag: "Delivery", summary: "Схема оплаты курьеров точки", handler: ({ ctx, query }) => {
    const outletId = query.get("outletId");
    if (!outletId) throw badRequest("Укажите точку");
    return deliv.getPaySettings(ctx, outletId);
  } }),
  r({ method: "PATCH", path: "/delivery/pay-settings/:outletId", tag: "Delivery", summary: "Сохранить схему оплаты курьеров", body: O.deliveryPaySettingsSchema, handler: ({ ctx, params, body }) => deliv.savePaySettings(ctx, params.outletId, body) }),
  r({ method: "POST", path: "/delivery/emulator/orders", tag: "Delivery", summary: "Эмулятор: тестовый заказ как из Яндекс Еды или Купера", created: true, body: O.emulatorOrderSchema, handler: ({ ctx, body }) => deliv.emulatorCreate(ctx, body) }),
  r({ method: "POST", path: "/delivery/emulator/orders/:id/advance", tag: "Delivery", summary: "Эмулятор: соседний статус агрегатора", body: O.aggregatorStatusSchema, handler: ({ ctx, params, body }) => deliv.emulatorAdvance(ctx, params.id, body.status) }),
  ...crud(com.deliveryZoneDef, "Delivery"),

  // ── Клиенты и маркетинг ──
  ...crud(com.customerDef, "Customers"),
  ...crud(com.campaignDef, "Marketing"),
  ...crud(com.promoCodeDef, "Marketing"),
  r({ method: "GET", path: "/marketing/stats", tag: "Marketing", summary: "Эффективность промокодов и кампаний", handler: ({ ctx }) => com.marketingStats(ctx) }),

  // ── Команда, документы, задачи ──
  ...crud(ppl.employeeDef, "Staff"),
  ...crud(ppl.shiftDef, "Staff"),
  r({ method: "GET", path: "/timesheet", tag: "Staff", summary: "Табель за период", handler: ({ ctx, query }) => {
    const q = period.parse(Object.fromEntries(query));
    return ppl.timesheet(ctx, { from: q.from ?? addDays(todayMsk(), -29), to: q.to ?? todayMsk() });
  } }),
  ...crud(ppl.documentDef, "Documents"),
  r({ method: "POST", path: "/work-tasks/:id/status", tag: "Tasks", summary: "Статус своей задачи", body: z.object({ status: z.enum(["TODO", "IN_PROGRESS", "BLOCKED", "DONE"]) }), handler: ({ ctx, params, body }) => ppl.setTaskStatus(ctx, params.id, body.status) }),
  ...crud(ppl.workTaskDef, "Tasks"),

  // ── Бюджеты и баланс ──
  ...crud(ppl.financeBudgetDef, "Finance"),
  r({ method: "GET", path: "/finance/budget-report", tag: "Finance", summary: "План-факт бюджета за месяц (month=ГГГГ-ММ)", handler: ({ ctx, query }) => {
    const m = query.get("month") ?? todayMsk().slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(m)) throw badRequest("month в формате ГГГГ-ММ");
    return plan.budgetReport(ctx, m);
  } }),
  r({ method: "GET", path: "/finance/balance-sheet", tag: "Finance", summary: "Управленческий баланс", handler: ({ ctx }) => plan.balanceSheet(ctx) }),

  // ── Аналитика, AI, главная ──
  r({ method: "GET", path: "/analytics", tag: "Analytics", summary: "Аналитика сети", handler: ({ ctx }) => an.networkAnalytics(ctx) }),
  r({ method: "GET", path: "/dashboard/ops", tag: "Analytics", summary: "Операционные показатели главной", handler: ({ ctx }) => ins.opsDashboard(ctx) }),
  r({ method: "GET", path: "/ai/status", tag: "AI", summary: "Режим AI-ассистента", handler: ({ ctx }) => ai.aiStatus(ctx) }),
  r({ method: "GET", path: "/ai/history", tag: "AI", summary: "История вопросов", handler: ({ ctx }) => ai.aiHistory(ctx) }),
  r({ method: "GET", path: "/ai/signals", tag: "AI", summary: "Проактивные сигналы: правила по посчитанным системой числам, со ссылками на разделы", handler: ({ ctx }) => { assertPerm(ctx, "ai.use"); return aiTools.analystSignals(ctx); } }),
  r({ method: "GET", path: "/ai/whatif/options", tag: "AI", summary: "Товары для сценариев «что если»", handler: ({ ctx }) => { assertPerm(ctx, "ai.use"); return aiTools.whatIfOptions(ctx); } }),
  r({
    method: "POST", path: "/ai/whatif", tag: "AI", summary: "Сценарий «что если»: выпечка, цена, средний чек",
    body: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("bake"), product: z.string().min(1).max(200), deltaQty: z.number().int().min(-500).max(500) }),
      z.object({ kind: z.literal("price"), product: z.string().min(1).max(200), pricePct: z.number().min(-50).max(100), volumePct: z.number().min(-90).max(200).optional() }),
      z.object({ kind: z.literal("avg_check"), deltaRub: z.number().min(-1000).max(1000) }),
    ]),
    handler: ({ ctx, body }) => { assertPerm(ctx, "ai.use"); return aiTools.whatIf(ctx, body); },
  }),
  r({ method: "GET", path: "/ai/summary", tag: "AI", summary: "Сводка дня: прогноз выручки и рекомендации выпечки", handler: ({ ctx }) => ai.daySummary(ctx) }),
  r({ method: "POST", path: "/ai/summary/refresh", tag: "AI", summary: "Обновить сводку дня (с дневным лимитом)", handler: ({ ctx }) => ai.refreshDaySummary(ctx) }),
  r({ method: "POST", path: "/ai/ask", tag: "AI", summary: "Вопрос ассистенту", limit: "ai", body: O.aiAskSchema, handler: ({ ctx, body }) => ai.askAi(ctx, body.question) }),
  r({ method: "GET", path: "/onboarding", tag: "System", summary: "Чек-лист первого запуска", handler: ({ ctx }) => onb.onboardingState(ctx) }),
  r({ method: "GET", path: "/settings", tag: "System", summary: "Системные настройки", handler: ({ ctx }) => settings.listSettings(ctx) }),
  r({ method: "PATCH", path: "/settings/:key", tag: "System", summary: "Изменить настройку", body: z.object({ value: z.union([z.boolean(), z.string().max(500), z.number()]) }), handler: ({ ctx, params, body }) => settings.setSetting(ctx, params.key, body.value) }),

  // ── Интеграции ──
  r({ method: "GET", path: "/integrations", tag: "Integrations", summary: "Статусы интеграций", handler: ({ ctx }) => integ.integrationsStatus(ctx) }),
  r({ method: "GET", path: "/integrations/logs", tag: "Integrations", summary: "Журнал синхронизации", handler: ({ ctx, query }) => integ.integrationLogs(ctx, query.get("key") ?? undefined) }),
  r({ method: "POST", path: "/integrations/:key/check", tag: "Integrations", summary: "Проверить подключение", handler: ({ ctx, params }) => integ.checkIntegration(ctx, params.key) }),
  r({ method: "POST", path: "/integrations/:key/actions/:action", tag: "Integrations", summary: "Действие адаптера (синхронизация, тест)", handler: ({ ctx, params, body }) => integ.runIntegrationAction(ctx, params.key, params.action, (body ?? {}) as Record<string, unknown>) }),

  // ── Экспорт ──
  r({ method: "GET", path: "/export-ops/:kind", tag: "Export", summary: "Экспорт: sales, stock, products, purchases, orders, timesheet, documents (?format=xlsx|pdf)", handler: async ({ ctx, params, query }) => {
    if (!exch.OPS_EXPORTS.includes(params.kind as exch.OpsExportKind)) throw badRequest("Неизвестный тип экспорта");
    const format = query.get("format") === "pdf" ? "pdf" : "xlsx";
    const { doc, fileName } = await exch.buildOpsExport(ctx, params.kind as exch.OpsExportKind, query);
    return fileResponse(format === "pdf" ? await toPdf(doc) : await toXlsx(doc), fileName, format);
  } }),

  // ── Публичное API для сайта ладно. (ключ X-Api-Key) ──
  r({ method: "GET", path: "/public/catalog", tag: "Public", summary: "Каталог, цены, точки (X-Api-Key)", auth: false, limit: "publicApi", handler: async ({ req }) => { assertSiteKey(req); return cat.publicCatalog(); } }),
  r({ method: "POST", path: "/public/orders", tag: "Public", summary: "Заказ с сайта, идемпотентно по externalId (X-Api-Key)", auth: false, limit: "publicApi", created: true, body: siteOrderSchema, handler: async ({ req, body }) => {
    assertSiteKey(req);
    const legalEntityId = body.legalEntityId ?? process.env.SITE_LEGAL_ENTITY_ID ?? (await db.legalEntity.findFirst({ orderBy: { createdAt: "asc" } }))?.id;
    if (!legalEntityId) throw badRequest("В системе нет юрлица для приёма заказов");
    const res = await com.createSiteOrder({ ...body, legalEntityId });
    if (!res.duplicate) void integ.notify(`Новый заказ с сайта №${res.number} на ${((res.totalKop ?? 0) / 100).toLocaleString("ru-RU")} ₽`, `site-order:${body.externalId}`, "orders");
    return res;
  } }),
  r({ method: "GET", path: "/public/orders/:externalId", tag: "Public", summary: "Статус заказа с сайта (X-Api-Key)", auth: false, limit: "publicApi", handler: async ({ req, params }) => { assertSiteKey(req); return com.siteOrderStatus(params.externalId); } }),
  r({ method: "GET", path: "/public/track/:token", tag: "Public", summary: "Страница трекинга заказа по секретному токену", auth: false, limit: "publicApi", handler: ({ params }) => deliv.guestTrack(params.token) }),
  r({ method: "POST", path: "/public/track/:token/tip", tag: "Public", summary: "Онлайн-чаевые недоступны без эквайринга", auth: false, limit: "publicApi", body: z.object({ tipKop: z.number().int() }), handler: () => deliv.guestTip() }),
  r({ method: "POST", path: "/public/track/:token/rating", tag: "Public", summary: "Оценка доставки со страницы трекинга", auth: false, limit: "publicApi", body: z.object({ score: z.number().int() }), handler: ({ params, body }) => deliv.guestRate(params.token, body.score) }),
];
