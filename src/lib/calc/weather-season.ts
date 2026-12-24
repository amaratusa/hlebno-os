/**
 * Контекстные коэффициенты спроса для «ладно. Intelligence»: погода и производственный календарь РФ.
 * Все коэффициенты — прозрачные эвристические правила (не ML). Обычный будний день без праздников = 1,00.
 * Функции чистые: погоду передаёт вызывающий код.
 */
import { addDays } from "@/lib/dates";
import { WEEKDAY_LONG, weekdayMsk } from "@/lib/calc/forecast";

export const WEATHER_UNAVAILABLE_NOTE = "Прогноз погоды временно недоступен — коэффициент 1,00";

export interface WeatherDay {
  date: string;
  weatherCode: number | null;
  tempMaxC: number | null;
  tempMinC: number | null;
  precipitationMm: number | null;
  precipitationProbabilityPct: number | null;
}

/** Разбор ответа Open-Meteo (daily). Некорректный ответ → пустой список. */
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function parseOpenMeteoDaily(json: unknown): WeatherDay[] {

  const d = (json as { daily?: Record<string, unknown[]> } | null)?.daily;
  if (!d || !Array.isArray(d.time)) return [];
  return d.time.map((t, i) => ({
    date: String(t),
    weatherCode: num(d.weather_code?.[i]),
    tempMaxC: num(d.temperature_2m_max?.[i]),
    tempMinC: num(d.temperature_2m_min?.[i]),
    precipitationMm: num(d.precipitation_sum?.[i]),
    precipitationProbabilityPct: num(d.precipitation_probability_max?.[i]),
  }));
}


export interface WeatherFactor {
  available: boolean;
  factor: number;
  label: string;
  note: string;
  day: WeatherDay | null;
}

export interface HolidayFactor {
  factor: number;
  kind: "holiday" | "pre_holiday" | "weekend" | "workday";
  isWeekend: boolean;
  isHoliday: boolean;
  isPreHoliday: boolean;
  name: string | null;
  note: string;
}

export interface ContextFactors {
  date: string;
  weekday: number;
  weekdayLabel: string;
  weather: WeatherFactor;
  holiday: HolidayFactor;
  /** weather.factor × holiday.factor, округлено до сотых. */
  combinedFactor: number;
  explanation: string;
}

export interface CalendarOptions {
  /** Коэффициент государственного праздника (по умолчанию 0,95: часть гостей уезжает/спит дольше). */
  holidayFactor?: number;
  /** Коэффициент предпраздничного дня (по умолчанию 1,05: покупки к праздничному столу). */
  preHolidayFactor?: number;
  /** Коэффициент выходного. По умолчанию 1,00: выходные уже учтены средним по дню недели. */
  weekendFactor?: number;
}

/** Государственные праздники РФ (фиксированные даты ст. 112 ТК РФ) + 31 декабря как предновогодний день. */
const FIXED_HOLIDAYS: Record<string, string> = {
  "01-01": "Новогодние каникулы",
  "01-02": "Новогодние каникулы",
  "01-03": "Новогодние каникулы",
  "01-04": "Новогодние каникулы",
  "01-05": "Новогодние каникулы",
  "01-06": "Новогодние каникулы",
  "01-07": "Рождество Христово",
  "01-08": "Новогодние каникулы",
  "02-23": "День защитника Отечества",
  "03-08": "Международный женский день",
  "05-01": "Праздник Весны и Труда",
  "05-09": "День Победы",
  "06-12": "День России",
  "11-04": "День народного единства",
  "12-31": "Предновогодний день",
};

export const CALENDAR_YEARS = [2026, 2027] as const;

export function rfHolidayName(date: string): string | null {
  const year = Number(date.slice(0, 4));
  if (!(CALENDAR_YEARS as readonly number[]).includes(year)) return null;
  return FIXED_HOLIDAYS[date.slice(5)] ?? null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const fmt = (n: number) => n.toFixed(2).replace(".", ",");

export function calendarFactor(date: string, opts: CalendarOptions = {}): HolidayFactor {
  const holidayF = opts.holidayFactor ?? 0.95;
  const preF = opts.preHolidayFactor ?? 1.05;
  const weekendF = opts.weekendFactor ?? 1;
  const wd = weekdayMsk(date);
  const isWeekend = wd >= 5;
  const name = rfHolidayName(date);
  const isHoliday = name !== null;
  const tomorrowName = rfHolidayName(addDays(date, 1));
  const isPreHoliday = !isHoliday && tomorrowName !== null;

  if (isHoliday) {
    return { factor: holidayF, kind: "holiday", isWeekend, isHoliday, isPreHoliday: false, name, note: NAME_HOLIDAY(name, holidayF) };
  }
  if (isPreHoliday) {
    return { factor: preF, kind: "pre_holiday", isWeekend, isHoliday, isPreHoliday, name: tomorrowName, note: NAME_PRE(tomorrowName!, preF) };
  }
  if (isWeekend) {
    return { factor: weekendF, kind: "weekend", isWeekend, isHoliday, isPreHoliday, name: null, note: "Выходной: коэффициент " + fmt(weekendF) + " — выходные уже учтены средним по дню недели" };
  }
  return { factor: 1, kind: "workday", isWeekend, isHoliday, isPreHoliday, name: null, note: "Обычный будний день: коэффициент 1,00" };
}

function NAME_HOLIDAY(name: string, f: number) { return name + ": коэффициент " + fmt(f) + " (эвристика)"; }
function NAME_PRE(name: string, f: number) { return "Предпраздничный день (завтра " + name + "): коэффициент " + fmt(f) + " (эвристика)"; }

const isSnow = (c: number | null) => c !== null && ((c >= 71 && c <= 77) || c === 85 || c === 86);
const isRain = (c: number | null) => c !== null && ((c >= 51 && c <= 67) || (c >= 80 && c <= 82) || c >= 95);

/**
 * Погодный коэффициент потока гостей пекарни/кофейни:
 * мороз ≤ −15 °C → 0,90; снег/метель или сильный дождь (≥ 5 мм) → 0,93; дождь/морось → 0,95;
 * ясно/малооблачно без осадков → 1,04; иначе 1,00.
 */
export function weatherFactor(day: WeatherDay | null | undefined): WeatherFactor {
  if (!day) return { available: false, factor: 1, label: "нет данных", note: WEATHER_UNAVAILABLE_NOTE, day: null };
  const precip = day.precipitationMm ?? 0;
  const code = day.weatherCode;
  let factor = 1;
  let label = "обычная погода";
  if (day.tempMinC !== null && day.tempMinC <= -15) { factor = 0.9; label = "сильный мороз до " + String(day.tempMinC).replace(".", ",") + " °C"; }
  else if (isSnow(code) || precip >= 5) { factor = 0.93; label = isSnow(code) ? "снег" : "сильные осадки " + String(precip).replace(".", ",") + " мм"; }
  else if (isRain(code) || precip >= 1) { factor = 0.95; label = "дождь/морось"; }
  else if (code !== null && code <= 1 && precip < 0.5) { factor = 1.04; label = "ясно, без осадков"; }
  const pct = Math.round((factor - 1) * 100);
  const note = "Погода: " + label + " — коэффициент " + fmt(factor) + (pct ? " (" + (pct > 0 ? "+" : "") + pct + "%)" : "") + " (эвристическое правило, не ML)";
  return { available: true, factor, label, note, day };
}

export function contextFactors(date: string, day: WeatherDay | null | undefined, opts: CalendarOptions = {}): ContextFactors {
  const weekday = weekdayMsk(date);
  const weather = weatherFactor(day);
  const holiday = calendarFactor(date, opts);
  const combined = round2(weather.factor * holiday.factor);
  const explanation = WEEKDAY_LONG[weekday] + " " + date.split("-").reverse().join(".") + ": " + holiday.note + "; " + weather.note + "; общий коэффициент " + fmt(combined) + ". День недели учтён отдельно — средним продаж по этому дню недели.";
  return { date, weekday, weekdayLabel: WEEKDAY_LONG[weekday], weather, holiday, combinedFactor: combined, explanation };
}
