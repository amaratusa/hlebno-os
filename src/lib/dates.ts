/** Даты без времени хранятся как полночь UTC; строковое представление — YYYY-MM-DD. */

export function parseDateOnly(s: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error("Неверный формат даты");
  const d = new Date(`${s}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) throw new Error("Неверная дата");
  return d;
}

export function toDateOnly(d: Date | null | undefined): string | null {
  if (!d) return null;
  return d.toISOString().slice(0, 10);
}

/** Сегодня по Москве в формате YYYY-MM-DD. */
export function todayMsk(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow" }).format(now);
}

export function addDays(s: string, days: number): string {
  const d = parseDateOnly(s);
  d.setUTCDate(d.getUTCDate() + days);
  return toDateOnly(d)!;
}

/** Прибавить месяцы, сохраняя день (с обрезкой до конца месяца). */
export function addMonths(s: string, months: number, anchorDay?: number): string {
  const d = parseDateOnly(s);
  const day = anchorDay ?? d.getUTCDate();
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return toDateOnly(target)!;
}

export function monthKey(s: string): string {
  return s.slice(0, 7);
}

export function startOfMonth(s: string): string {
  return s.slice(0, 7) + "-01";
}

export function endOfMonth(s: string): string {
  const d = parseDateOnly(startOfMonth(s));
  return toDateOnly(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)))!;
}

const MONTHS = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];

export function formatMonth(key: string): string {
  const [y, m] = key.split("-");
  return `${MONTHS[Number(m) - 1]} ${y}`;
}

export function formatDate(s: string | null | undefined): string {
  if (!s) return "—";
  const [y, m, d] = s.slice(0, 10).split("-");
  return `${d}.${m}.${y}`;
}

export function formatDateTime(iso: string | Date): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return new Intl.DateTimeFormat("ru-RU", {
    timeZone: "Europe/Moscow",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d) + " МСК";
}

export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let cur = startOfMonth(from);
  const end = startOfMonth(to);
  while (cur <= end && out.length < 240) {
    out.push(monthKey(cur));
    cur = addMonths(cur, 1);
  }
  return out;
}
