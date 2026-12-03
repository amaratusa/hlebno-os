/**
 * Отметка прихода и ухода: опоздание = фактический приход позже планового начала смены больше чем на допуск.
 * Время смены в графике — московское «ЧЧ:ММ».
 */
export const LATE_GRACE_MIN = 5;

export function plannedStart(date: string, startTime: string): Date {
  const [h, m] = startTime.split(":").map((x) => Number(x));
  const hh = String(Number.isFinite(h) ? h : 0).padStart(2, "0");
  const mm = String(Number.isFinite(m) ? m : 0).padStart(2, "0");
  return new Date(`${date}T${hh}:${mm}:00+03:00`);
}

/** Минуты опоздания (0, если пришёл вовремя или раньше). null — отметки прихода нет. */
export function lateMinutes(date: string, startTime: string, checkInAt: Date | string | null | undefined): number | null {
  if (!checkInAt) return null;
  const at = typeof checkInAt === "string" ? new Date(checkInAt) : checkInAt;
  const diff = Math.round((at.getTime() - plannedStart(date, startTime).getTime()) / 60_000);
  return Math.max(0, diff);
}

export function isLate(minutes: number | null, grace = LATE_GRACE_MIN): boolean {
  return minutes !== null && minutes > grace;
}

export interface AttendanceShift { date: string; startTime: string; status: string; checkInAt: Date | string | null }

export interface AttendanceSummary {
  /** Смены с отметкой прихода или пропуском (без будущих и неотмеченных). */
  counted: number;
  onTime: number;
  late: number;
  absent: number;
  /** Смены из графика без отметки прихода (прошедшие). */
  unmarked: number;
  avgLateMin: number | null;
}

/** Сводка по прошедшим сменам. Пропуск (ABSENT) считается как «не вовремя». */
export function summarizeAttendance(shifts: AttendanceShift[], today: string, grace = LATE_GRACE_MIN): AttendanceSummary {
  let onTime = 0, late = 0, absent = 0, unmarked = 0, lateSum = 0;
  for (const s of shifts) {
    if (s.date > today) continue;
    if (s.status === "ABSENT") { absent++; continue; }
    const m = lateMinutes(s.date, s.startTime, s.checkInAt);
    if (m === null) { if (s.date < today) unmarked++; continue; }
    if (isLate(m, grace)) { late++; lateSum += m; } else onTime++;
  }
  const counted = onTime + late + absent;
  return { counted, onTime, late, absent, unmarked, avgLateMin: late ? Math.round(lateSum / late) : null };
}
