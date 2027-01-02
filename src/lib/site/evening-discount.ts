/**
 * Вечерняя скидка «Спасаем выпечку» (пункт 10).
 * Действует строго с startHourMsk (20:00) до endHourMsk (21:00) по Москве (Europe/Moscow)
 * и ТОЛЬКО на категорию «Выпечка» (хлеб и прочие категории не участвуют).
 */

export interface EveningDiscountConfig {
  enabled: boolean;
  discountPct: number;
  startHourMsk: number;
  endHourMsk: number;
}

export const DEFAULT_EVENING_DISCOUNT_CONFIG: EveningDiscountConfig = {
  enabled: true,
  discountPct: 30,
  startHourMsk: 20,
  endHourMsk: 21,
};

export const EVENING_DISCOUNT_CATEGORY = "Выпечка";

export interface MskClock {
  hour: number;
  minute: number;
  formatted: string;
}

export function getMskClock(now: Date = new Date()): MskClock {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Moscow",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);

  const hourRaw = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  const minuteRaw = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
  // Node ICU may emit "24" for midnight in some locales
  const hour = hourRaw === 24 ? 0 : hourRaw;
  const minute = minuteRaw;
  const formatted = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  return { hour, minute, formatted };
}

/**
 * Парсит QA-override времени вида "HH:MM" (только при явном флаге окружения).
 * Возвращает null, если строка невалидна.
 */
export function parseQaTimeOverride(raw: string | null | undefined): MskClock | null {
  if (!raw) return null;
  const m = raw.trim().match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (!m) return null;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  return {
    hour,
    minute,
    formatted: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
  };
}

export function normalizeEveningDiscountConfig(raw: unknown): EveningDiscountConfig {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_EVENING_DISCOUNT_CONFIG };
  const obj = raw as Record<string, unknown>;
  const enabled = typeof obj.enabled === "boolean" ? obj.enabled : DEFAULT_EVENING_DISCOUNT_CONFIG.enabled;
  const pctNum = Number(obj.discountPct);
  const discountPct = Number.isFinite(pctNum)
    ? Math.max(0, Math.min(70, Math.round(pctNum)))
    : DEFAULT_EVENING_DISCOUNT_CONFIG.discountPct;
  const startRaw = Number(obj.startHourMsk);
  const endRaw = Number(obj.endHourMsk);
  const startHourMsk = Number.isInteger(startRaw) && startRaw >= 0 && startRaw <= 23
    ? startRaw
    : DEFAULT_EVENING_DISCOUNT_CONFIG.startHourMsk;
  const endHourMsk = Number.isInteger(endRaw) && endRaw > startHourMsk && endRaw <= 24
    ? endRaw
    : Math.max(startHourMsk + 1, DEFAULT_EVENING_DISCOUNT_CONFIG.endHourMsk);
  return { enabled, discountPct, startHourMsk, endHourMsk };
}

/**
 * Проверяет, принадлежит ли товар категории «Выпечка».
 * Строго «Выпечка» — «Хлеб», «Сладкое» и прочие категории возвращают false.
 */
export function isPastryCategory(categoryName: string | null | undefined): boolean {
  if (!categoryName) return false;
  return categoryName.trim().toLowerCase() === "выпечка";
}

export function isEveningDiscountActive(
  config: EveningDiscountConfig,
  nowOrClock: Date | MskClock = new Date(),
): boolean {
  if (!config.enabled || config.discountPct <= 0) return false;
  const clock = nowOrClock instanceof Date ? getMskClock(nowOrClock) : nowOrClock;
  return clock.hour >= config.startHourMsk && clock.hour < config.endHourMsk;
}

export interface EveningPriceResult {
  originalPriceKop: bigint;
  unitPriceKop: bigint;
  discountPerUnitKop: bigint;
  discountPct: number;
  applied: boolean;
}

/**
 * Рассчитывает итоговую цену единицы товара в копейках с округлением до целого рубля,
 * чтобы витрина и сервер совпадали до рубля.
 */
export function applyEveningDiscountKop(
  priceKop: bigint,
  categoryName: string | null | undefined,
  config: EveningDiscountConfig,
  nowOrClock: Date | MskClock = new Date(),
): EveningPriceResult {
  if (priceKop <= BigInt(0) || !isPastryCategory(categoryName) || !isEveningDiscountActive(config, nowOrClock)) {
    return {
      originalPriceKop: priceKop,
      unitPriceKop: priceKop,
      discountPerUnitKop: BigInt(0),
      discountPct: 0,
      applied: false,
    };
  }
  const origRub = Math.round(Number(priceKop) / 100);
  const discountedRub = Math.max(1, Math.round((origRub * (100 - config.discountPct)) / 100));
  const unitPriceKop = BigInt(discountedRub * 100);
  const discountPerUnitKop = priceKop > unitPriceKop ? priceKop - unitPriceKop : BigInt(0);
  return {
    originalPriceKop: priceKop,
    unitPriceKop,
    discountPerUnitKop,
    discountPct: config.discountPct,
    applied: discountPerUnitKop > BigInt(0),
  };
}

export function buildEveningDiscountPayload(
  config: EveningDiscountConfig,
  nowOrClock: Date | MskClock = new Date(),
) {
  const clock = nowOrClock instanceof Date ? getMskClock(nowOrClock) : nowOrClock;
  const active = isEveningDiscountActive(config, clock);
  const startStr = `${String(config.startHourMsk).padStart(2, "0")}:00`;
  const endStr = `${String(config.endHourMsk).padStart(2, "0")}:00`;
  return {
    enabled: config.enabled,
    active,
    discountPct: config.discountPct,
    startHourMsk: config.startHourMsk,
    endHourMsk: config.endHourMsk,
    category: EVENING_DISCOUNT_CATEGORY,
    mskTime: clock.formatted,
    teaser: `С ${startStr} до ${endStr} скидка −${config.discountPct}% на выпечку`,
  };
}
