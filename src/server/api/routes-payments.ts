import { z } from "zod";
import { defineRoute as r, type RouteDef } from "./router";
import * as P from "@/lib/schemas-pos";
import * as pay from "../services/payments";
import { paymentsReconciliation } from "../services/payment-reports";
import { resolveActor, POS_CASHIER_COOKIE } from "../services/pos";
import { readCookie, type AuthCtx } from "../auth/context";
import { badRequest } from "../errors";
import { todayMsk, addDays } from "@/lib/dates";

const actor = (ctx: AuthCtx, req: Request) => resolveActor(ctx, readCookie(req.headers.get("cookie"), POS_CASHIER_COOKIE));
const outletParam = (q: URLSearchParams) => {
  const id = q.get("outletId");
  if (!id) throw badRequest("Укажите точку (outletId)");
  return id;
};
const day = (v: string | null, d: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : d);

export const paymentRoutes: RouteDef[] = [
  r({ method: "GET", path: "/pos/payment-settings", tag: "Payments", summary: "Платёжные настройки точки: провайдеры карты и СБП (секреты не возвращаются)", handler: ({ ctx, query }) => pay.getPaymentSettings(ctx, outletParam(query)) }),
  r({ method: "PATCH", path: "/pos/payment-settings", tag: "Payments", summary: "Сохранить провайдера карты и СБП для точки; секреты шифруются и клиенту не отдаются", body: P.paymentSettingsSchema, handler: ({ ctx, body }) => pay.updatePaymentSettings(ctx, body) }),
  r({ method: "POST", path: "/pos/payment-settings/test", tag: "Payments", summary: "Проверить связь с провайдером (эмулятор отвечает; заготовки банков — «не подключено»)", body: P.paymentTestSchema, handler: ({ ctx, body }) => pay.testPaymentConnection(ctx, body) }),
  r({ method: "GET", path: "/pos/payments", tag: "Payments", summary: "Платежи точки или смены", handler: ({ ctx, query }) => pay.listShiftPayments(ctx, { outletId: outletParam(query), shiftId: query.get("shiftId") ?? undefined }) }),
  r({ method: "POST", path: "/pos/payments", tag: "Payments", summary: "Начать оплату картой (сумма на терминал) или по СБП (динамический QR); идемпотентно по clientId", body: P.payStartSchema, created: true, handler: async ({ ctx, req, body }) => pay.startPayment(await actor(ctx, req), body) }),
  r({ method: "POST", path: "/pos/payments/manual", tag: "Payments", summary: "Подтвердить карту вручную, когда терминал не отвечает (нужен руководитель)", body: P.payManualSchema, created: true, handler: async ({ ctx, req, body }) => pay.manualPayment(await actor(ctx, req), body) }),
  r({ method: "GET", path: "/pos/payments/:id", tag: "Payments", summary: "Состояние платежа (касса опрашивает каждую секунду-две)", handler: ({ ctx, params }) => pay.getPayment(ctx, params.id) }),
  r({ method: "POST", path: "/pos/payments/:id/cancel", tag: "Payments", summary: "Отменить ожидающий платёж", body: z.object({}).optional(), handler: async ({ ctx, req, params }) => pay.cancelPayment(await actor(ctx, req), params.id) }),
  r({ method: "POST", path: "/pos/payments/:id/emulate", tag: "Payments", summary: "Эмулятор: «клиент оплатил» или «отклонить»", body: P.payEmulateSchema, handler: async ({ ctx, req, params, body }) => pay.emulateDecision(await actor(ctx, req), params.id, body) }),
  r({ method: "POST", path: "/pos/payments/:id/reverse", tag: "Payments", summary: "Вернуть деньги по оплате, не попавшей в чек (нужен руководитель)", body: P.payReverseSchema, handler: async ({ ctx, req, params, body }) => pay.reversePayment(await actor(ctx, req), params.id, body) }),
  r({
    method: "GET", path: "/payments-reconciliation", tag: "Payments", summary: "Сверка платежей провайдеров с чеками кассы за период (для сверки с выпиской банка)",
    handler: ({ ctx, query }) => paymentsReconciliation(ctx, { from: day(query.get("from"), addDays(todayMsk(), -6)), to: day(query.get("to"), todayMsk()), outletId: query.get("outletId") ?? undefined }),
  }),
];
