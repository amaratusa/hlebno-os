"use client";

import { CalendarClock, CloudSun, PackageX, ShoppingBasket, TriangleAlert } from "lucide-react";
import { Pill } from "@/components/kit/page";
import { cn } from "@/lib/utils";
import type { getSmartBakePlan } from "@/server/ops/forecast";

type PlanData = Awaited<ReturnType<typeof getSmartBakePlan>>;
export type BakeRow = PlanData["rows"][number];
export type PlanContext = PlanData["contextFactors"];

const q = (n: number) => {
  const v = Math.round(n * 10) / 10;
  return Number.isInteger(v) ? String(v) : v.toFixed(1).replace(".", ",");
};
export const factorLabel = (n: number) => "×" + n.toFixed(2).replace(".", ",");

export const RISK_LABEL: Record<BakeRow["surplusRiskLevel"], string> = { low: "Низкий", medium: "Средний", high: "Высокий" };
const RISK_TONE: Record<BakeRow["surplusRiskLevel"], "olive" | "warning" | "danger"> = { low: "olive", medium: "warning", high: "danger" };

/** Бейджи «ладно. Intelligence» для одной позиции плана выпечки. */
export function BakeRiskBadges({ row, className }: { row: BakeRow; className?: string }) {
  const expiring = row.expiringRawCount > 0 || row.expiringProductQty > 0;
  const deficit = row.maxProducibleQty !== null ? Math.max(0, row.recommendedQty - row.maxProducibleQty) : 0;
  return (
    <div className={cn("flex flex-wrap items-center gap-1", className)}>
      {row.preordersQty > 0 && (
        <Pill tone={row.preordersDriveDemand ? "dark" : "info"} className="whitespace-normal">
          <ShoppingBasket className="size-3" aria-hidden />
          Предзаказы на дату: {q(row.preordersQty)} шт{row.preordersCount > 1 ? ` (${row.preordersCount} зак.)` : ""}
          {row.preordersDriveDemand ? " · определяют план" : ""}
        </Pill>
      )}
      {row.ingredientConstraint && row.maxProducibleQty !== null && (
        <Pill tone="danger" className="whitespace-normal">
          <PackageX className="size-3 shrink-0" aria-hidden />
          Лимит сырья: хватает на {q(row.maxProducibleQty)} шт{deficit > 0 ? ` — дефицит ${q(deficit)} шт` : ""}
          {row.limitingIngredient ? ` (${row.limitingIngredient.name})` : ""}
        </Pill>
      )}
      {expiring && (
        <Pill tone="warning" className="whitespace-normal">
          <CalendarClock className="size-3 shrink-0" aria-hidden />
          Сроки ≤ 2 дн.
          {row.expiringRawCount > 0 ? `: сырьё — ${row.expiringRawCount} парт.` : ""}
          {row.expiringProductQty > 0 ? `${row.expiringRawCount > 0 ? "," : ":"} готовое — ${q(row.expiringProductQty)} шт` : ""}
        </Pill>
      )}
      <Pill tone={RISK_TONE[row.surplusRiskLevel]} className="whitespace-normal">
        {row.surplusRiskLevel !== "low" && <TriangleAlert className="size-3" aria-hidden />}
        Риск излишков: {RISK_LABEL[row.surplusRiskLevel]}
      </Pill>
    </div>
  );
}

/** Баннер погоды и календаря РФ для целевой даты плана выпечки. */
export function ContextFactorBanner({ context, weatherAvailable, className }: { context: PlanContext; weatherAvailable?: boolean; className?: string }) {
  const w = context.weather;
  const day = w.day;
  const temp = day && day.tempMaxC !== null ? `${day.tempMinC !== null ? Math.round(day.tempMinC) + "…" : ""}${Math.round(day.tempMaxC)} °C` : null;
  return (
    <div className={cn("flex flex-col gap-2 rounded-xl border bg-card px-4 py-3 sm:flex-row sm:items-start sm:gap-3", className)}>
      <CloudSun className="hidden size-5 shrink-0 text-olive sm:block" aria-hidden />
      <div className="min-w-0 flex-1 text-sm">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium">Погода СПб и календарь на {context.date.split("-").reverse().slice(0, 2).join(".")} ({context.weekdayLabel})</span>
          <Pill tone={w.available ? "info" : "neutral"}>Погода {factorLabel(w.factor)}</Pill>
          <Pill tone={context.holiday.factor !== 1 ? "info" : "neutral"}>Календарь {factorLabel(context.holiday.factor)}</Pill>
          <Pill tone="olive">Итого {factorLabel(context.combinedFactor)}</Pill>
        </div>
        <p className="mt-1 break-words text-xs text-muted-foreground">
          {w.available && day
            ? `${w.label}${temp ? ", " + temp : ""}${day.precipitationMm !== null ? `, осадки ${q(day.precipitationMm)} мм` : ""}${day.precipitationProbabilityPct !== null ? ` (вероятность ${day.precipitationProbabilityPct}%)` : ""}. `
            : ""}
          {context.explanation}
        </p>
        <p className="mt-0.5 text-[11px] text-muted-foreground">
          Коэффициенты — прозрачные эвристические правила поверх среднего по дню недели{weatherAvailable === false || !w.available ? "; прогноз погоды сейчас недоступен, поэтому коэффициент погоды 1,00" : ""}.
        </p>
      </div>
    </div>
  );
}
