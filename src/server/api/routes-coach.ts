import { z } from "zod";
import { defineRoute as r, type RouteDef } from "./router";
import * as coach from "../services/role-coach";
import * as att from "../services/attendance";

const normsSchema = z.object({
  norms: z.record(z.string().max(60), z.number().min(0).max(1_000_000).nullable()).optional(),
  autoTune: z.boolean().optional(),
  peerMinShifts: z.number().int().min(5).max(500).optional(),
  roleTasksEnabled: z.boolean().optional(),
});
const markSchema = z.object({ checkIn: z.string().max(5).nullish(), checkOut: z.string().max(5).nullish(), absent: z.boolean().optional() });

export const coachRoutes: RouteDef[] = [
  r({ method: "GET", path: "/coach/me", tag: "Coach", summary: "Моя карточка коуча по должности: показатели, нормы, задачи смены, приход вовремя", handler: ({ ctx }) => coach.myCoachCard(ctx) }),
  r({ method: "GET", path: "/coach/team", tag: "Coach", summary: "Команда по должностям: краткие карточки (руководитель)", handler: ({ ctx }) => coach.teamCoach(ctx) }),
  r({ method: "GET", path: "/coach/users/:userId", tag: "Coach", summary: "Карточка анализа сотрудника (руководитель)", handler: ({ ctx, params }) => coach.teamMemberCard(ctx, params.userId) }),
  r({ method: "GET", path: "/coach/norms", tag: "Coach", summary: "Нормы по должностям: стартовые, подстроенные, заданные", handler: ({ ctx }) => coach.roleNorms(ctx) }),
  r({ method: "PATCH", path: "/coach/norms", tag: "Coach", summary: "Изменить нормы по должностям и порог базы", body: normsSchema, handler: ({ ctx, body }) => coach.updateRoleNorms(ctx, body) }),
  r({ method: "GET", path: "/attendance/today", tag: "Attendance", summary: "Моя смена сегодня и отметка прихода", handler: ({ ctx }) => att.attendanceToday(ctx) }),
  r({ method: "POST", path: "/attendance/check-in", tag: "Attendance", summary: "Отметить приход на смену", body: z.object({}).optional(), handler: ({ ctx }) => att.checkIn(ctx) }),
  r({ method: "POST", path: "/attendance/check-out", tag: "Attendance", summary: "Отметить уход со смены", body: z.object({}).optional(), handler: ({ ctx }) => att.checkOut(ctx) }),
  r({ method: "PATCH", path: "/attendance/shifts/:id", tag: "Attendance", summary: "Отметка прихода/ухода или пропуска руководителем", body: markSchema, handler: ({ ctx, params, body }) => att.markAttendance(ctx, params.id, body) }),
];
