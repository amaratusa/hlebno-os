import { z } from "zod";
import { defineRoute as r, type RouteDef } from "./router";
import * as E from "@/lib/schemas-earnings";
import * as earn from "../services/earnings";
import { resolveActor, POS_CASHIER_COOKIE } from "../services/pos";
import { readCookie } from "../auth/context";
import { badRequest } from "../errors";

const monthParam = (m: string) => {
  if (!/^\d{4}-\d{2}$/.test(m)) throw badRequest("Месяц в формате ГГГГ-ММ");
  return m;
};

export const earningsRoutes: RouteDef[] = [
  r({ method: "GET", path: "/earnings/me", tag: "Earnings", summary: "Мой заработок: начислено, прогноз, норма, цели коуча, разборы смен", handler: ({ ctx }) => earn.myEarnings(ctx) }),
  r({ method: "GET", path: "/earnings/me/today", tag: "Earnings", summary: "Норма и цели текущей смены (для виджета кассы)", handler: ({ ctx }) => earn.myToday(ctx) }),
  r({
    method: "GET", path: "/pos/coach", tag: "Earnings", summary: "Виджет кассы: норма и цели смены текущего кассира",
    handler: async ({ ctx, req }) => earn.myToday((await resolveActor(ctx, readCookie(req.headers.get("cookie"), POS_CASHIER_COOKIE))).cashier),
  }),
  r({ method: "GET", path: "/earnings/team", tag: "Earnings", summary: "Мотивация команды: начисления, бюджет бонусов, нормы и цели", handler: ({ ctx, query }) => earn.teamEarnings(ctx, query.get("month")) }),
  r({ method: "PATCH", path: "/earnings/settings", tag: "Earnings", summary: "Правила мотивации: бюджет, границы бонусов, наценка нормы", body: E.earningSettingsSchema, handler: ({ ctx, body }) => earn.updateSettings(ctx, body) }),
  r({ method: "PATCH", path: "/earnings/profiles/:userId", tag: "Earnings", summary: "Условия оплаты сотрудника", body: E.earningProfileSchema, handler: ({ ctx, params, body }) => earn.updateProfile(ctx, params.userId, body) }),
  r({ method: "PATCH", path: "/earnings/goals/:id", tag: "Earnings", summary: "Цель коуча: одобрить, изменить, отключить", body: E.coachGoalPatchSchema, handler: ({ ctx, params, body }) => earn.patchGoal(ctx, params.id, body) }),
  r({ method: "POST", path: "/earnings/users/:userId/goals/regenerate", tag: "Earnings", summary: "Пересчитать цели коуча на сегодня", handler: ({ ctx, params }) => earn.regenerateGoals(ctx, params.userId) }),
  r({ method: "POST", path: "/earnings/users/:userId/adjustments", tag: "Earnings", summary: "Штраф или корректировка", created: true, body: E.adjustmentSchema, handler: ({ ctx, params, body }) => earn.addAdjustment(ctx, params.userId, body) }),
  r({ method: "DELETE", path: "/earnings/adjustments/:id", tag: "Earnings", summary: "Удалить штраф или корректировку", handler: ({ ctx, params }) => earn.deleteAdjustment(ctx, params.id) }),
  r({ method: "POST", path: "/earnings/tasks/:id/decide", tag: "Earnings", summary: "Подтвердить или отклонить награду за задачу", body: E.taskRewardDecisionSchema, handler: ({ ctx, params, body }) => earn.decideTaskReward(ctx, params.id, body.approve, body.comment) }),
  r({ method: "GET", path: "/earnings/payroll/:month", tag: "Earnings", summary: "Расчётный лист за месяц", handler: ({ ctx, params }) => earn.payrollSheet(ctx, monthParam(params.month)) }),
  r({ method: "POST", path: "/earnings/payroll/:month/approve", tag: "Earnings", summary: "Утвердить расчётный лист и начислить ФОТ в финансах", body: z.object({}).optional(), handler: ({ ctx, params }) => earn.approvePayroll(ctx, monthParam(params.month)) }),
  r({ method: "POST", path: "/earnings/payroll/:month/reopen", tag: "Earnings", summary: "Вернуть расчётный лист в черновик", body: z.object({}).optional(), handler: ({ ctx, params }) => earn.reopenPayroll(ctx, monthParam(params.month)) }),
];
