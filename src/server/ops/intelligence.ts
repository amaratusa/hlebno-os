import "server-only";
import { can, type AuthCtx } from "@/server/auth/context";
import { addDays, todayMsk } from "@/lib/dates";
import { forecastHorizon } from "@/lib/calc/forecast";
import { contextFactors, type ContextFactors } from "@/lib/calc/weather-season";
import { qtyLabel } from "@/lib/calc/intelligence";
import { salesLite } from "@/server/services/ops/insights";
import { summarize } from "@/lib/calc/sales";
import { purchaseRecommendations } from "@/server/services/ops/purchasing";
import { analystSignals } from "@/server/services/ops/ai-tools";
import { aiConfigured } from "@/server/integrations/others";
import { getSetting } from "@/server/services/settings";
import { isDemo } from "@/server/demo";
import { getSmartBakePlan } from "./forecast";
import { getWeatherForecast, weatherDayFor } from "./weather";

async function safe<T>(f: () => Promise<T>): Promise<T | null> {
  try { return await f(); } catch { return null; }
}

const rub = (kop: number) => Math.round(kop / 100).toLocaleString("ru-RU") + " ₽";
const dm = (d: string) => d.split("-").reverse().slice(0, 2).join(".");

/**
 * Единый обзор «ладно. Intelligence». Все числа — детерминированные расчёты по данным ОС;
 * ИИ (если подключён) только объясняет их. Разделы, на которые у пользователя нет прав, возвращаются как null.
 */
export async function getIntelligenceOverview(ctx: AuthCtx, opts?: { date?: string; bufferPct?: number }) {
  const today = todayMsk();
  const weather = await getWeatherForecast(ctx);

  const bakePlan = can(ctx, "production.view") ? await safe(() => getSmartBakePlan(ctx, { ...opts, weather })) : null;
  const targetDate = bakePlan?.targetDate ?? (opts?.date && /^\d{4}-\d{2}-\d{2}$/.test(opts.date) ? opts.date : addDays(today, 1));
  const targetContext: ContextFactors = bakePlan?.contextFactors ?? contextFactors(targetDate, weatherDayFor(weather, targetDate));

  // Прогноз выручки на 7 дней: среднее по тому же дню недели за 8 недель (как в /ai) × контекст дня.
  let revenueForecast: null | { date: string; weekdayLabel: string; baseForecastKop: number; samples: number; contextFactor: number; forecastKop: number }[] = null;
  if (can(ctx, "sales.view")) {
    const sales = await safe(() => salesLite(ctx, addDays(today, -56), addDays(today, -1)));
    if (sales) {
      const series = summarize(sales).byDay.map((d) => ({ date: d.date, value: d.kop }));
      revenueForecast = forecastHorizon(series, today, 7, 8).map((r) => {
        const cf = contextFactors(r.date, weatherDayFor(weather, r.date)).combinedFactor;
        return { date: r.date, weekdayLabel: r.weekdayLabel, baseForecastKop: r.forecast, samples: r.samples, contextFactor: cf, forecastKop: Math.round(r.forecast * cf) };
      });
    }
  }

  const weatherStrip = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(today, i + 1);
    const cf = contextFactors(date, weatherDayFor(weather, date));
    return { date, weekdayLabel: cf.weekdayLabel, day: cf.weather.day, weatherFactor: cf.weather.factor, weatherNote: cf.weather.note, holiday: cf.holiday, combinedFactor: cf.combinedFactor };
  });

  const purchases = can(ctx, "purchasing.view") ? await safe(() => purchaseRecommendations(ctx, 7)) : null;
  const topShortages = purchases
    ? [...purchases].sort((a, b) => b.recommendMilli - a.recommendMilli).slice(0, 10)
    : null;

  const signals = await safe(() => analystSignals(ctx));

  const providerConfigured = aiConfigured();
  const externalAllowed = isDemo() ? providerConfigured : providerConfigured && ((await safe(() => getSetting<boolean>("ai.allowExternal"))) ?? false);
  const aiStatus = {
    providerConfigured,
    externalAllowed,
    mode: externalAllowed ? ("model" as const) : ("deterministic" as const),
    note: externalAllowed
      ? "ИИ подключён: объясняет рассчитанные системой числа, но не считает их."
      : "ИИ-модель не подключена: показаны точные расчёты системы и автоматические пояснения.",
  };

  // Детерминированные пояснения на русском — работают и без ключа ИИ.
  const summary: string[] = [];
  summary.push("План на " + dm(targetDate) + " (" + targetContext.weekdayLabel + "): " + targetContext.explanation);
  if (bakePlan) {
    const total = bakePlan.rows.reduce((a, r) => a + r.plannedQty, 0);
    const pre = bakePlan.rows.reduce((a, r) => a + r.preordersQty, 0);
    summary.push("Всего к выпечке по плану: " + qtyLabel(total) + " шт по " + bakePlan.rows.length + " позициям" + (pre > 0 ? ", из них предзаказов на дату " + qtyLabel(pre) + " шт" : "") + ".");
    const limited = bakePlan.rows.filter((r) => r.ingredientConstraint);
    if (limited.length) summary.push("Не хватает сырья: " + limited.slice(0, 5).map((r) => r.productName + " — " + (r.ingredientNote ?? "")).join("; ") + ".");
    const risky = bakePlan.rows.filter((r) => r.surplusRiskLevel === "high");
    if (risky.length) summary.push("Высокий риск излишков: " + risky.slice(0, 5).map((r) => r.productName).join(", ") + " — проверьте объём перед запуском.");
    const expiring = bakePlan.rows.filter((r) => r.expiringRawCount > 0 || r.expiringProductQty > 0);
    if (expiring.length) summary.push("Есть партии со сроком годности в ближайшие 2 дня по позициям: " + expiring.slice(0, 5).map((r) => r.productName).join(", ") + ".");
    if (bakePlan.existingTasksCount > 0) summary.push("На эту дату уже создано заданий в цех: " + bakePlan.existingTasksCount + ".");
  }
  if (revenueForecast) {
    const sum = revenueForecast.reduce((a, r) => a + r.forecastKop, 0);
    summary.push("Прогноз выручки на 7 дней: " + rub(sum) + " (среднее по дням недели с поправкой на погоду и календарь).");
  }
  if (topShortages?.length) summary.push("К закупке рекомендовано позиций сырья: " + purchases!.length + ", в первую очередь: " + topShortages.slice(0, 3).map((s) => s.name).join(", ") + ".");
  if (signals?.signals.length) summary.push("Активных сигналов: " + signals.signals.length + ", из них критичных: " + signals.signals.filter((s) => s.level === "critical").length + ".");
  summary.push("Все числа рассчитаны алгоритмами по данным ОС; рекомендации утверждает управляющий.");

  return {
    generatedAt: new Date().toISOString(),
    today,
    targetDate,
    principle: "Прогнозы рассчитываются алгоритмами на реальных данных, ИИ только объясняет их.",
    contextFactors: targetContext,
    weather: { available: weather.available, source: weather.source, lat: weather.lat, lng: weather.lng, coordsSource: weather.coordsSource, fetchedAt: weather.fetchedAt },
    weatherStrip,
    bakePlan,
    revenueForecast,
    purchaseRecommendations: topShortages,
    signals,
    aiStatus,
    summary,
  };
}
