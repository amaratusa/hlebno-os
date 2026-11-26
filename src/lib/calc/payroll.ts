/** Табель: часы смены и начисления по ставке (оценка, не расчёт зарплаты для бухгалтерии). */

export function shiftMinutes(start: string, end: string, breakMinutes = 0): number {
  const [sh, sm] = start.split(":").map(Number);
  const [eh, em] = end.split(":").map(Number);
  let m = eh * 60 + em - (sh * 60 + sm);
  if (m <= 0) m += 24 * 60; // ночная смена через полночь
  return Math.max(0, m - breakMinutes);
}

export function accrual(p: { payType: "HOURLY" | "SHIFT" | "MONTHLY"; rateKop: number | null; minutes: number; shifts: number }): number | null {
  if (p.rateKop === null) return null;
  if (p.payType === "HOURLY") return Math.round((p.rateKop * p.minutes) / 60);
  if (p.payType === "SHIFT") return p.rateKop * p.shifts;
  return null; // оклад — начисляет бухгалтерия
}
