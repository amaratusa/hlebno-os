/** Фактическая отметка прихода и ухода со смены — основа для опозданий в коуче и аналитике. */
import { db } from "../db";
import { audit } from "../audit";
import { assertPerm, type AuthCtx } from "../auth/context";
import { assertOutlet } from "../auth/outlet-scope";
import { badRequest, conflict, forbidden, notFound } from "../errors";
import { parseDateOnly, toDateOnly, todayMsk } from "@/lib/dates";
import { LATE_GRACE_MIN, isLate, lateMinutes } from "@/lib/calc/attendance";

function view(s: { id: string; date: Date; startTime: string; endTime: string; status: string; checkInAt: Date | null; checkOutAt: Date | null; checkInSource: string | null } | null) {
  if (!s) return null;
  const date = toDateOnly(s.date)!;
  const late = lateMinutes(date, s.startTime, s.checkInAt);
  return { id: s.id, date, startTime: s.startTime, endTime: s.endTime, status: s.status, checkInAt: s.checkInAt, checkOutAt: s.checkOutAt, source: s.checkInSource, lateMin: late, late: isLate(late), graceMin: LATE_GRACE_MIN };
}

async function myShiftToday(ctx: AuthCtx) {
  const emp = await db.employee.findUnique({ where: { userId: ctx.user.id }, select: { id: true, status: true } });
  if (!emp || emp.status !== "ACTIVE") return { employee: false as const, shift: null };
  const shift = await db.shift.findFirst({ where: { employeeId: emp.id, date: parseDateOnly(todayMsk()), status: { not: "ABSENT" } }, orderBy: { startTime: "asc" } });
  return { employee: true as const, shift };
}

export async function attendanceToday(ctx: AuthCtx) {
  const r = await myShiftToday(ctx);
  return { hasEmployee: r.employee, shift: view(r.shift) };
}

export async function checkIn(ctx: AuthCtx) {
  const r = await myShiftToday(ctx);
  if (!r.employee) throw forbidden("Учётная запись не привязана к карточке сотрудника");
  if (!r.shift) throw badRequest("На сегодня в графике нет вашей смены. Попросите руководителя добавить смену или отметить приход.");
  if (r.shift.checkInAt) throw conflict("Приход уже отмечен");
  const s = await db.shift.update({ where: { id: r.shift.id }, data: { checkInAt: new Date(), checkInSource: "SELF", checkInById: ctx.user.id } });
  await audit(ctx, "attendance.checkIn", "shift", s.id, { summary: `Приход ${s.startTime}` });
  return view(s);
}

export async function checkOut(ctx: AuthCtx) {
  const r = await myShiftToday(ctx);
  if (!r.shift) throw badRequest("На сегодня в графике нет вашей смены");
  if (!r.shift.checkInAt) throw badRequest("Сначала отметьте приход");
  if (r.shift.checkOutAt) throw conflict("Уход уже отмечен");
  const s = await db.shift.update({ where: { id: r.shift.id }, data: { checkOutAt: new Date(), status: "DONE" } });
  await audit(ctx, "attendance.checkOut", "shift", s.id, { summary: `Уход, смена до ${s.endTime}` });
  return view(s);
}

const hhmm = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Руководитель ставит или правит отметку (время МСК «ЧЧ:ММ» в день смены) или отмечает пропуск. */
export async function markAttendance(ctx: AuthCtx, shiftId: string, input: { checkIn?: string | null; checkOut?: string | null; absent?: boolean }) {
  assertPerm(ctx, "staff.edit");
  const shift = await db.shift.findUnique({ where: { id: shiftId }, include: { employee: true } });
  if (!shift || !ctx.legalEntityIds.includes(shift.employee.legalEntityId)) throw notFound("Смена не найдена");
  await assertOutlet(ctx, shift.outletId ?? shift.employee.outletId, shift.employee.legalEntityId);
  const date = toDateOnly(shift.date)!;
  const at = (v: string | null | undefined) => {
    if (v === undefined) return undefined;
    if (v === null || v === "") return null;
    if (!hhmm.test(v)) throw badRequest("Время в формате ЧЧ:ММ");
    return new Date(`${date}T${v}:00+03:00`);
  };
  const checkInAt = at(input.checkIn);
  const checkOutAt = at(input.checkOut);
  if (checkInAt && checkOutAt && checkOutAt < checkInAt) throw badRequest("Уход раньше прихода");
  const s = await db.shift.update({
    where: { id: shift.id },
    data: {
      ...(input.absent ? { status: "ABSENT" as const, checkInAt: null, checkOutAt: null } : {}),
      ...(checkInAt === undefined || input.absent ? {} : { checkInAt, checkInSource: checkInAt ? "MANAGER" : null, checkInById: checkInAt ? ctx.user.id : null }),
      ...(checkOutAt === undefined || input.absent ? {} : { checkOutAt, ...(checkOutAt ? { status: "DONE" as const } : {}) }),
    },
  });
  await audit(ctx, "attendance.mark", "shift", s.id, { summary: input.absent ? "Отмечен пропуск" : `Приход ${input.checkIn ?? "—"}, уход ${input.checkOut ?? "—"}` });
  return view(s);
}
