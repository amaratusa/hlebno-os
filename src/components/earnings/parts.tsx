"use client";

import { CheckCircle2, Circle, Target } from "lucide-react";
import { Pill, Progress } from "@/components/kit/page";
import { formatRub } from "@/lib/money";
import { uniqueLiveGoals } from "@/lib/calc/earnings";
import { cn } from "@/lib/utils";

export const GOAL_KIND_LABELS: Record<string, string> = { EXPIRY_SELL: "Срок годности", WEAK_SPOT: "Слабое место", PRODUCT_QTY: "Товар", AVG_CHECK: "Средний чек", RECEIPTS: "Чеки", CATEGORY_REVENUE: "Категория" };
export const EARNING_KIND_LABELS: Record<string, string> = {
  NORM: "Норма смены", NORM_TIER: "Перевыполнение нормы", GOAL: "Цель коуча", TASK: "Задача", METRIC: "Показатель роли", PENALTY: "Штраф", ADJUST: "Корректировка", TIP: "Чаевые", DELIVERY_SHIFT: "Смена курьера", DELIVERY_ORDER: "За доставку", DELIVERY_KM: "За километры",
};
export const GOAL_STATUS_LABELS: Record<string, string> = { PROPOSED: "Ждёт одобрения", ACTIVE: "Активна", DISABLED: "Отключена", ACHIEVED: "Выполнена", MISSED: "Не выполнена" };

/** Сумма без копеек — для крупных цифр заработка. */
export const rub0 = (kop: number) => formatRub(Math.round(kop / 100) * 100);

export interface GoalView {
  id: string;
  kind?: string;
  title: string;
  rewardKop: number;
  status: string;
  reason?: string | null;
  /** Ключ для отличия целей одного вида (срок годности — по товару). */
  dedupeKey?: string | null;
  /** Цель по сроку годности: срок партии. */
  untilLabel?: string | null;
  progress: { current: number; target: number; pct: number; done: boolean; label: string } | null;
}

/** Цели смены с прогрессом: в кабинете и в кассе. */
export function GoalList({ goals, compact, empty }: { goals: GoalView[]; compact?: boolean; empty?: string }) {
  const list = uniqueLiveGoals(goals.map((g) => ({ ...g, kind: g.kind ?? g.title })));
  if (!list.length) return <div className="px-1 py-2 text-xs text-muted-foreground">{empty ?? "Целей на смену нет"}</div>;
  return (
    <ul className={cn("flex flex-col", compact ? "gap-2" : "gap-3")}>
      {list.map((g) => {
        const done = g.status === "ACHIEVED" || (g.status === "ACTIVE" && g.progress?.done);
        return (
          <li key={g.id} className="min-w-0">
            <div className="flex items-start gap-2">
              {done ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-olive" aria-hidden /> : g.status === "MISSED" ? <Circle className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden /> : <Target className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />}
              <div className="min-w-0 flex-1">
                {(g.kind === "EXPIRY_SELL" || g.kind === "WEAK_SPOT") && (
                  <div className="mb-0.5 flex flex-wrap gap-1" data-testid={g.kind === "EXPIRY_SELL" ? "goal-expiry" : "goal-weak"}>
                    {g.kind === "EXPIRY_SELL" ? <Pill tone="warning">срок{g.untilLabel ? ` до ${g.untilLabel}` : ""}</Pill> : <Pill tone="info">слабое место</Pill>}
                  </div>
                )}
                <div className="flex items-start justify-between gap-2">
                  <span className={cn("min-w-0 break-words text-sm leading-snug", compact && "text-[13px]", done && "font-medium")}>{g.title}</span>
                  <Pill tone={done ? "olive" : "neutral"} className="shrink-0">+{rub0(g.rewardKop)}</Pill>
                </div>
                {g.progress && g.status !== "DISABLED" && (
                  <div className="mt-1.5 flex items-center gap-2">
                    <div className="flex-1"><Progress value={g.progress.pct} tone={done ? "olive" : g.progress.pct >= 60 ? "olive" : "warning"} /></div>
                    <span className="num shrink-0 text-[11px] text-muted-foreground">{g.progress.label}</span>
                  </div>
                )}
                {!compact && g.reason && <div className="mt-1 break-words text-xs text-muted-foreground">{g.reason}</div>}
                {g.status === "PROPOSED" && <div className="mt-1 text-xs text-warning">Ждёт одобрения руководителя</div>}
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export interface TodayView {
  revenueKop: number; receipts: number; normKop: number; leftToNormKop: number; tierLineKop: number; coldStart: boolean; normExplain: string; normOverridden: boolean;
  normBonusKop: number; tierBonusKop: number; normEnabled: boolean; earnedKop: number; onCloseKop: number; goals: GoalView[];
}

/** Норма смены: прогресс выручки кассира к личной норме. */
export function NormBar({ t, compact }: { t: TodayView; compact?: boolean }) {
  const pct = t.normKop ? Math.min(100, Math.round((t.revenueKop / t.normKop) * 100)) : 0;
  const met = t.revenueKop >= t.normKop;
  const tierMet = t.revenueKop >= t.tierLineKop;
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <span className={cn("text-sm", compact && "text-[13px]")}>
          {met ? <span className="font-medium text-olive">Норма выполнена{t.normEnabled ? `: +${rub0(t.normBonusKop + (tierMet ? t.tierBonusKop : 0))}` : ""}</span> : <>До нормы осталось <span className="num font-semibold">{rub0(t.leftToNormKop)}</span></>}
        </span>
        <span className="num text-xs text-muted-foreground">{rub0(t.revenueKop)} из {rub0(t.normKop)}</span>
      </div>
      <div className="mt-1.5"><Progress value={pct} tone={met ? "olive" : pct >= 70 ? "olive" : "warning"} /></div>
      {!compact && (
        <div className="mt-1 text-xs text-muted-foreground">
          {t.normExplain}{t.coldStart && !t.normOverridden ? " · коуч пока на общих правилах" : ""}
          {t.normEnabled && !tierMet && t.tierBonusKop > 0 ? ` · при ${rub0(t.tierLineKop)} ещё +${rub0(t.tierBonusKop)}` : ""}
        </div>
      )}
    </div>
  );
}
