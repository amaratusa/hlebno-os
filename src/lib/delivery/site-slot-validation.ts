import { badRequest } from "@/server/errors";

/**
 * Интервалы доставки с сайта «ладно.». Те же интервалы и тот же запас времени,
 * что использует строка «Ближайшее: … · расчётное» в шапке сайта.
 * Часы работы пекарни 08:00–21:00 МСК; интервалы по 2 часа.
 */
export const DELIVERY_SLOT_START_HOURS = [10, 12, 14, 16, 18] as const;
export const DELIVERY_SLOT_HOURS = 2;
export const DELIVERY_LEAD_MINUTES = 60;
const MSK_OFFSET_MS = 3 * 3600_000;

export const DELIVERY_SLOT_INVALID_MESSAGE = "Выберите доступный интервал доставки";
export const DELIVERY_SLOT_TOO_SOON_MESSAGE = "Этот интервал доставки уже недоступен — выберите более поздний";

type MskParts = { dayIndex: number; minutes: number; second: number; ms: number };

function mskParts(d: Date): MskParts {
  const shifted = new Date(d.getTime() + MSK_OFFSET_MS);
  return {
    dayIndex: Math.floor(shifted.getTime() / 86400_000),
    minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(),
    second: shifted.getUTCSeconds(),
    ms: shifted.getUTCMilliseconds(),
  };
}

/** Минимальный час начала интервала на сегодня (МСК). */
export function minDeliveryStartHourToday(now: Date): number {
  const p = mskParts(now);
  return Math.ceil((p.minutes + DELIVERY_LEAD_MINUTES) / 60);
}

export type DeliverySlotCheck = { start: Date; end: Date; day: "today" | "tomorrow" };

/**
 * Проверяет интервал доставки. dueEndIso необязателен; если передан — должен быть ровно через 2 часа.
 */
export function validateDeliverySlot(dueIso: string, dueEndIso: string | null | undefined, now: Date = new Date()): DeliverySlotCheck {
  const start = new Date(dueIso);
  if (Number.isNaN(start.getTime())) throw badRequest("Некорректное время доставки");
  const sp = mskParts(start);
  if (sp.second !== 0 || sp.ms !== 0 || sp.minutes % 60 !== 0) throw badRequest(DELIVERY_SLOT_INVALID_MESSAGE);
  const startHour = sp.minutes / 60;
  if (!(DELIVERY_SLOT_START_HOURS as readonly number[]).includes(startHour)) throw badRequest(DELIVERY_SLOT_INVALID_MESSAGE);

  const end = new Date(start.getTime() + DELIVERY_SLOT_HOURS * 3600_000);
  if (dueEndIso) {
    const e = new Date(dueEndIso);
    if (Number.isNaN(e.getTime()) || e.getTime() !== end.getTime()) throw badRequest(DELIVERY_SLOT_INVALID_MESSAGE);
  }

  const np = mskParts(now);
  const diffDays = sp.dayIndex - np.dayIndex;
  if (diffDays < 0) throw badRequest(DELIVERY_SLOT_TOO_SOON_MESSAGE);
  if (diffDays > 1) throw badRequest("Можно выбрать интервал только на сегодня или завтра");
  if (diffDays === 0 && startHour < minDeliveryStartHourToday(now)) throw badRequest(DELIVERY_SLOT_TOO_SOON_MESSAGE);
  return { start, end, day: diffDays === 0 ? "today" : "tomorrow" };
}
