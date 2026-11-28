/**
 * Детерминированный прогноз: среднее за тот же день недели по последним неделям.
 * Модель эти числа не считает — только объясняет.
 */
import { addDays } from "@/lib/dates";

export const WEEKDAY_SHORT = ["пн", "вт", "ср", "чт", "пт", "сб", "вс"] as const;
export const WEEKDAY_LONG = ["понедельник", "вторник", "среда", "четверг", "пятница", "суббота", "воскресенье"] as const;

/** День недели по Москве: 0 — понедельник. */
export function weekdayMsk(date: string): number {
  return (new Date(`${date}T12:00:00+03:00`).getDay() + 6) % 7;
}

export interface SeriesPoint { date: string; value: number }

/** Среднее значение того же дня недели за `weeks` полных недель до targetDate (сама дата не входит). */
export function weekdaySeasonalAverage(series: SeriesPoint[], targetDate: string, weeks = 8): { forecast: number; samples: number; weekday: number } {
  const weekday = weekdayMsk(targetDate);
  const from = addDays(targetDate, -weeks * 7);
  const samples = series.filter((s) => s.date >= from && s.date < targetDate && weekdayMsk(s.date) === weekday);
  if (!samples.length) return { forecast: 0, samples: 0, weekday };
  return { forecast: Math.round(samples.reduce((a, s) => a + s.value, 0) / samples.length), samples: samples.length, weekday };
}

/** Прогноз на следующие `days` дней после `today`. */
export function forecastHorizon(series: SeriesPoint[], today: string, days = 7, weeks = 8) {
  return Array.from({ length: days }, (_, i) => {
    const date = addDays(today, i + 1);
    const r = weekdaySeasonalAverage(series, date, weeks);
    return { date, weekday: r.weekday, weekdayLabel: WEEKDAY_SHORT[r.weekday], forecast: r.forecast, samples: r.samples };
  });
}

export interface ProductHistory {
  key: string;
  name: string;
  /** Продажи в штуках по дням. */
  byDate: { date: string; qty: number }[];
  onHand: number;
  writeoffQty14d: number;
  soldQty14d: number;
}

function qtyLabel(n: number) {
  const v = Math.round(n * 10) / 10;
  return Number.isInteger(v) ? String(v) : v.toFixed(1).replace(".", ",");
}

/** Рекомендация выпечки/заказа на targetDate: прогноз спроса с поправкой на списания минус остаток. */
export function bakeRecommendation(p: ProductHistory, targetDate: string, weeks = 8) {
  const { forecast, samples, weekday } = weekdaySeasonalAverage(p.byDate.map((d) => ({ date: d.date, value: d.qty })), targetDate, weeks);
  const writeoffRate = p.soldQty14d > 0 ? Math.min(p.writeoffQty14d / p.soldQty14d, 0.5) : 0;
  const recommendQty = Math.max(0, Math.ceil(forecast * (1 + writeoffRate) - p.onHand));
  const parts = [
    samples ? `по ${WEEKDAY_SHORT[weekday]} за ${samples} нед. в среднем ${qtyLabel(forecast)} шт` : "мало наблюдений по этому дню недели",
  ];
  if (p.onHand > 0) parts.push(`остаток ${qtyLabel(p.onHand)} шт`);
  if (writeoffRate > 0) parts.push(`списания ${Math.round(writeoffRate * 100)}% за 14 дней`);
  parts.push(recommendQty > 0 ? `выпечь ${qtyLabel(recommendQty)} шт` : "дополнительная выпечка не нужна");
  return {
    key: p.key,
    name: p.name,
    forecastQty: forecast,
    onHand: p.onHand,
    writeoffRate,
    recommendQty,
    samples,
    weekday,
    reason: parts.join(", ") + ".",
  };
}

export function bakeRecommendations(products: ProductHistory[], targetDate: string, weeks = 8, limit = 15) {
  return products
    .map((p) => bakeRecommendation(p, targetDate, weeks))
    .filter((p) => p.forecastQty > 0 || p.recommendQty > 0 || p.onHand > 0)
    .sort((a, b) => b.recommendQty - a.recommendQty || b.forecastQty - a.forecastQty)
    .slice(0, limit);
}
