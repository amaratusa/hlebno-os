import { z } from "zod";
import { defineRoute as r, type RouteDef } from "./router";
import * as P from "@/lib/schemas-pos";
import * as pos from "../services/pos";
import * as pre from "../services/preorders";
import { posInsights } from "../services/pos-insights";
import * as display from "../services/pos-display";
import * as displayX from "../services/pos-display-extras";
import * as writeoffs from "../services/ops/writeoffs";
import * as O from "@/lib/schemas-ops";
import { cookieOptions, readCookie, SESSION_COOKIE, type AuthCtx } from "../auth/context";
import { endTerminalSession } from "../services/terminal";
import { badRequest } from "../errors";

const actor = (ctx: AuthCtx, req: Request) => pos.resolveActor(ctx, readCookie(req.headers.get("cookie"), pos.POS_CASHIER_COOKIE));
const outletParam = (q: URLSearchParams) => {
  const id = q.get("outletId");
  if (!id) throw badRequest("Укажите точку (outletId)");
  return id;
};

function withCookie(data: unknown, cookie: string, maxAgeSec: number) {
  return new Response(JSON.stringify(data), {
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Set-Cookie": `${pos.POS_CASHIER_COOKIE}=${cookie}; ${cookieOptions(maxAgeSec)}` },
  });
}

export const posRoutes: RouteDef[] = [
  r({ method: "GET", path: "/pos/bootstrap", tag: "POS", summary: "Старт кассы: точки, смена, кассиры, каталог, режим ККТ", handler: async ({ ctx, req, query }) => pos.posBootstrap(await actor(ctx, req), query.get("outletId")) }),
  r({ method: "GET", path: "/pos/catalog", tag: "POS", summary: "Каталог кассы по точке", handler: ({ ctx, query }) => pos.posCatalog(ctx, outletParam(query)) }),
  r({ method: "GET", path: "/pos/stock", tag: "POS", summary: "Остатки готовой продукции на витрине точки", handler: ({ ctx, query }) => pos.posStock(ctx, outletParam(query)) }),
  r({ method: "GET", path: "/pos/insights", tag: "POS", summary: "Помощник продавца: личные итоги смены или итоги точки (по праву кассира)", handler: ({ ctx, query, req }) => posInsights(ctx, outletParam(query), new Date(), readCookie(req.headers.get("cookie"), pos.POS_CASHIER_COOKIE)) }),
  r({ method: "GET", path: "/pos/cashiers", tag: "POS", summary: "Кассиры с PIN на точке", handler: ({ ctx, query }) => pos.listCashiers(ctx, outletParam(query)) }),
  r({
    method: "POST", path: "/pos/cashier", tag: "POS", summary: "Вход кассира по PIN (быстрая смена кассира)", body: P.cashierLoginSchema.extend({ outletId: z.string().min(1).max(40) }),
    handler: async ({ ctx, body }) => {
      const res = await pos.cashierLogin(ctx, body.outletId, body.userId, body.pin);
      return withCookie({ cashier: res.cashier }, res.cookie, 12 * 3600);
    },
  }),
  r({ method: "DELETE", path: "/pos/cashier", tag: "POS", summary: "Выход кассира (вернуться к владельцу сессии)", handler: async () => withCookie({ ok: true }, "", 0) }),
  r({ method: "POST", path: "/pos/pin", tag: "POS", summary: "Задать PIN кассы (свой или сотрудника — для users.manage)", body: P.setPinSchema, handler: ({ ctx, body }) => pos.setPin(ctx, body.pin, body.userId) }),
  r({ method: "GET", path: "/pos/pin-candidates", tag: "POS", summary: "Сотрудники с доступом к кассе (для назначения PIN)", handler: ({ ctx }) => pos.pinCandidates(ctx) }),

  r({ method: "GET", path: "/pos/shift", tag: "POS", summary: "Текущая открытая смена точки", handler: ({ ctx, query }) => pos.currentShift(ctx, outletParam(query)) }),
  r({ method: "GET", path: "/pos/shifts", tag: "POS", summary: "Последние смены точки", handler: ({ ctx, query }) => pos.listShifts(ctx, outletParam(query)) }),
  r({ method: "POST", path: "/pos/shifts", tag: "POS", summary: "Открыть смену", body: P.shiftOpenSchema, created: true, handler: async ({ ctx, req, body }) => pos.openShift(await actor(ctx, req), body.outletId, body.openingCashKop) }),
  r({ method: "GET", path: "/pos/shifts/:id", tag: "POS", summary: "Итоги смены (X-отчёт без печати)", handler: ({ ctx, params }) => pos.shiftReport(ctx, params.id) }),
  r({ method: "POST", path: "/pos/shifts/:id/x", tag: "POS", summary: "X-отчёт на ККТ", handler: async ({ ctx, req, params }) => pos.reportX(await actor(ctx, req), params.id) }),
  r({
    method: "POST", path: "/pos/shifts/:id/close", tag: "POS", summary: "Закрыть смену (Z-отчёт). На кассе точки после закрытия сотрудник выходит из системы", body: P.shiftCloseSchema,
    handler: async ({ ctx, req, params, body }) => {
      const res = await pos.closeShift(await actor(ctx, req), params.id, body.countedCashKop);
      const loggedOut = await endTerminalSession(ctx);
      const h = new Headers({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      h.append("Set-Cookie", `${pos.POS_CASHIER_COOKIE}=; ${cookieOptions(0)}`);
      if (loggedOut) h.append("Set-Cookie", `${SESSION_COOKIE}=; ${cookieOptions(0)}`);
      return new Response(JSON.stringify({ ...res, loggedOut }, (_k, v) => (typeof v === "bigint" ? Number(v) : v)), { headers: h });
    },
  }),
  r({ method: "POST", path: "/pos/shifts/:id/cash", tag: "POS", summary: "Внесение / изъятие наличных", body: P.cashOpSchema, created: true, handler: async ({ ctx, req, params, body }) => pos.cashOperation(await actor(ctx, req), params.id, body.type, body.amountKop, body.reason) }),

  r({ method: "GET", path: "/pos/receipts", tag: "POS", summary: "Чеки кассы (по смене или точке)", handler: ({ ctx, query }) => pos.listPosReceipts(ctx, { shiftId: query.get("shiftId") ?? undefined, outletId: query.get("outletId") ?? undefined, q: query.get("q") ?? undefined }) }),
  r({ method: "POST", path: "/pos/receipts", tag: "POS", summary: "Продажа: записать и пробить чек (идемпотентно по clientId)", body: P.posSaleSchema, created: true, handler: async ({ ctx, req, body }) => pos.createPosSale(await actor(ctx, req), body) }),
  r({ method: "GET", path: "/pos/receipts/:id", tag: "POS", summary: "Чек кассы", handler: ({ ctx, params }) => pos.getPosReceipt(ctx, params.id) }),
  r({ method: "POST", path: "/pos/receipts/:id/refund", tag: "POS", summary: "Возврат по чеку (нужно подтверждение управляющего)", body: P.posRefundSchema, created: true, handler: async ({ ctx, req, params, body }) => pos.refundReceipt(await actor(ctx, req), params.id, body) }),
  r({ method: "POST", path: "/pos/receipts/:id/cancel", tag: "POS", summary: "Аннулировать непробитый чек", body: P.posCancelSchema, handler: async ({ ctx, req, params, body }) => pos.cancelReceipt(await actor(ctx, req), params.id, body) }),
  r({ method: "POST", path: "/pos/receipts/:id/retry", tag: "POS", summary: "Повторить пробитие чека", handler: async ({ ctx, req, params }) => pos.retryFiscal(await actor(ctx, req), params.id) }),
  r({ method: "POST", path: "/pos/fiscal/:kind/:id", tag: "POS", summary: "Результат ККТ от кассы (receipt, shift-open, shift-close, cash)", body: P.fiscalAckSchema, handler: async ({ ctx, req, params, body }) => pos.fiscalAck(await actor(ctx, req), params.kind, params.id, body) }),

  // Заказы на кассе: предоплата, сборка по факту, окончательный расчёт, отмена с возвратом предоплаты.
  r({ method: "GET", path: "/pos/orders", tag: "POS", summary: "Заказы точки для кассы: открытые и закрытые за сутки, с остатком к оплате и платежами", handler: ({ ctx, query }) => pre.posOrders(ctx, outletParam(query)) }),
  r({ method: "GET", path: "/pos/order-context", tag: "POS", summary: "Режим ККТ, открытая смена и подтверждающие для оплаты заказа вне кассы", handler: ({ ctx, query }) => pre.orderPosContext(ctx, outletParam(query)) }),
  r({ method: "GET", path: "/pos/orders/:id", tag: "POS", summary: "Заказ для кассы", handler: ({ ctx, params }) => pre.posOrder(ctx, params.id) }),
  r({ method: "POST", path: "/pos/orders/:id/prepay", tag: "POS", summary: "Принять предоплату по заказу: чек предоплаты (аванс, не выручка)", body: P.orderPrepaySchema, created: true, handler: async ({ ctx, req, params, body }) => pre.takePrepayment(await actor(ctx, req), params.id, body) }),
  r({ method: "POST", path: "/pos/orders/:id/assemble", tag: "POS", summary: "Сборка: фактический вес по позициям, пересчёт суммы заказа", body: P.orderAssembleSchema, handler: ({ ctx, params, body }) => pre.assembleOrder(ctx, params.id, body) }),
  r({ method: "POST", path: "/pos/orders/:id/settle", tag: "POS", summary: "Выдать заказ: окончательный расчёт с зачётом предоплаты, доплата или возврат переплаты", body: P.orderSettleSchema, created: true, handler: async ({ ctx, req, params, body }) => pre.settleOrder(await actor(ctx, req), params.id, body) }),
  r({ method: "POST", path: "/pos/orders/:id/cancel", tag: "POS", summary: "Отменить заказ; предоплата возвращается чеком возврата", body: P.orderCancelRefundSchema, handler: async ({ ctx, req, params, body }) => pre.cancelOrderWithRefund(await actor(ctx, req), params.id, body) }),

  r({ method: "POST", path: "/pos/display/session", tag: "POS", summary: "Сессия экрана покупателя: код и ссылка для другого устройства", body: P.displaySessionSchema, handler: ({ ctx, body }) => display.ensurePosDisplay(ctx, body.outletId, body.terminalKey, body.rotate) }),
  r({ method: "POST", path: "/pos/display", tag: "POS", summary: "Опубликовать состояние чека на экран покупателя", body: P.displayPushSchema, handler: ({ ctx, body }) => display.pushPosDisplay(ctx, body.outletId, body.terminalKey, body.state, body.at) }),
  r({ method: "GET", path: "/pos/display", tag: "POS", summary: "Текущее состояние экрана покупателя этой кассы", handler: ({ ctx, query }) => display.getPosDisplay(ctx, query.get("outletId"), query.get("terminalKey")) }),
  r({
    method: "GET", path: "/pos/display/view", tag: "POS", summary: "Публичное состояние экрана по ссылке или короткому коду (без входа)", auth: false,
    limit: "displayView",
    handler: ({ query }) => {
      const token = query.get("token");
      if (!token) throw badRequest("Укажите ссылку экрана");
      return display.viewPosDisplay(token, null);
    },
  }),
  r({
    method: "GET", path: "/pos/display/code", tag: "POS", summary: "Публичное состояние экрана по короткому коду", auth: false,
    limit: "displayCode",
    handler: ({ query }) => {
      const code = query.get("code");
      if (!code) throw badRequest("Укажите код экрана");
      return display.redeemPosDisplayCode(code);
    },
  }),

  // ── Экран покупателя: слайды, фото, оценка (публично, по секрету ссылки или ключу терминала) ──
  r({
    method: "GET", path: "/pos/display/content", tag: "POS", summary: "Контент экрана покупателя: слайды новинок и хитов, QR-ссылки, настройки подсказок и оценки (без входа, по ссылке экрана)", auth: false,
    limit: "displayView",
    handler: async ({ query }) => displayX.displayContent(await displayX.resolveDisplay({ token: query.get("token"), terminalKey: query.get("terminalKey") })),
  }),
  r({
    method: "GET", path: "/pos/display/photo", tag: "POS", summary: "Фото товара для слайда экрана покупателя (без входа, по ссылке экрана)", auth: false,
    limit: "displayView",
    handler: async ({ query }) => {
      const id = query.get("id");
      if (!id) throw badRequest("Укажите фото");
      const row = await displayX.resolveDisplay({ token: query.get("token"), terminalKey: query.get("terminalKey") });
      const { mimeType, data } = await displayX.displayPhoto(row, id);
      return new Response(new Uint8Array(data), { headers: { "Content-Type": mimeType, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=3600" } });
    },
  }),
  r({
    method: "POST", path: "/pos/display/rate", tag: "POS", summary: "Оценка покупки на экране покупателя (без входа, по ссылке экрана): один чек — одна оценка", auth: false,
    limit: "displayRate", body: P.displayRateSchema,
    handler: async ({ body }) => displayX.rateReceipt(await displayX.resolveDisplay({ token: body.token, terminalKey: body.terminalKey }), body.receiptId, body.score),
  }),
  r({ method: "GET", path: "/pos/display/settings", tag: "POS", summary: "Настройки экрана покупателя точки: слайды, подсказки, QR-ссылки, оценка", handler: ({ ctx, query }) => displayX.getDisplaySettings(ctx, outletParam(query)) }),
  r({ method: "PATCH", path: "/pos/display/settings", tag: "POS", summary: "Сохранить настройки экрана покупателя точки", body: P.displaySettingsPatchSchema, handler: ({ ctx, body }) => displayX.saveDisplaySettings(ctx, body.outletId, body.settings) }),
  r({ method: "GET", path: "/pos/ratings", tag: "POS", summary: "Оценки покупателей: руководителю по точке, кассирам и дням; продавцу только свои", handler: ({ ctx, query }) => displayX.ratingsReport(ctx, { outletId: query.get("outletId"), from: query.get("from"), to: query.get("to"), mine: query.get("mine") === "1" }) }),

  r({ method: "GET", path: "/pos/write-off-showcase", tag: "POS", summary: "Остаток витрины для списания в конце смены", handler: ({ ctx, query }) => writeoffs.showcaseStock(ctx, undefined, outletParam(query)) }),
  r({ method: "POST", path: "/pos/write-off-showcase", tag: "POS", summary: "Черновик акта списания по остатку витрины", created: true, body: O.writeOffShowcaseSchema, handler: ({ ctx, body }) => writeoffs.createFromShowcase(ctx, body) }),
  r({ method: "GET", path: "/pos/settings", tag: "POS", summary: "Настройки ККТ АТОЛ", handler: ({ ctx }) => pos.getAtolSettings(ctx) }),
  r({ method: "PATCH", path: "/pos/settings", tag: "POS", summary: "Изменить настройки ККТ АТОЛ", body: P.atolSettingsSchema, handler: ({ ctx, body }) => pos.updateAtolSettings(ctx, body) }),
];
