import "server-only";
import { db } from "@/server/db";
import type { AuthCtx } from "@/server/auth/context";
import { parseOpenMeteoDaily, type WeatherDay } from "@/lib/calc/weather-season";

/** Пекарня: ул Парашютная, д 23 к 2 (Санкт-Петербург). */
export const DEFAULT_BAKERY_COORDS = { lat: 60.020125, lng: 30.270934 } as const;
const TIMEOUT_MS = 3000;
const TTL_MS = 30 * 60 * 1000;

export interface WeatherForecast {
  available: boolean;
  source: "open-meteo";
  lat: number;
  lng: number;
  coordsSource: "outlet" | "default";
  days: WeatherDay[];
  fetchedAt: string | null;
  error: string | null;
}

const cache = new Map<string, { at: number; value: WeatherForecast }>();

export async function bakeryCoords(ctx: AuthCtx): Promise<{ lat: number; lng: number; coordsSource: "outlet" | "default" }> {
  try {
    const outlet = await db.outlet.findFirst({
      where: { legalEntityId: { in: ctx.legalEntityIds }, lat: { not: null }, lng: { not: null } },
      orderBy: { createdAt: "asc" },
      select: { lat: true, lng: true },
    });
    if (outlet?.lat != null && outlet?.lng != null) return { lat: outlet.lat, lng: outlet.lng, coordsSource: "outlet" };
  } catch { /* координаты по умолчанию */ }
  return { ...DEFAULT_BAKERY_COORDS, coordsSource: "default" };
}

/** Прогноз Open-Meteo на 7 дней (без ключа). Ошибка/таймаут → available: false, без выдуманной погоды. */
export async function getWeatherForecast(ctx: AuthCtx, opts?: { fetchImpl?: typeof fetch; now?: number }): Promise<WeatherForecast> {
  const { lat, lng, coordsSource } = await bakeryCoords(ctx);
  const key = lat.toFixed(4) + "," + lng.toFixed(4);
  const now = opts?.now ?? Date.now();
  const hit = cache.get(key);
  if (hit && now - hit.at < TTL_MS) return hit.value;

  const url = "https://api.open-meteo.com/v1/forecast?latitude=" + lat + "&longitude=" + lng +
    "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max&timezone=Europe%2FMoscow&forecast_days=7";
  let value: WeatherForecast;
  try {
    const res = await (opts?.fetchImpl ?? fetch)(url, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const days = parseOpenMeteoDaily(await res.json());
    if (!days.length) throw new Error("пустой прогноз");
    value = { available: true, source: "open-meteo", lat, lng, coordsSource, days, fetchedAt: new Date(now).toISOString(), error: null };
    cache.set(key, { at: now, value });
  } catch (e) {
    value = { available: false, source: "open-meteo", lat, lng, coordsSource, days: [], fetchedAt: null, error: e instanceof Error ? e.message : "ошибка" };
    // Ошибку не кэшируем надолго: повтор через минуту.
    cache.set(key, { at: now - TTL_MS + 60_000, value });
  }
  return value;
}

export function weatherDayFor(forecast: WeatherForecast, date: string): WeatherDay | null {
  if (!forecast.available) return null;
  return forecast.days.find((d) => d.date === date) ?? null;
}

export function clearWeatherCache() { cache.clear(); }
