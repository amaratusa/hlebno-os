"use client";

import { useMemo, useState } from "react";
import { AlertTriangle, ArrowUpRight, ChevronDown, ChevronUp, Clock, Flame, Lightbulb, Plus, Sparkles, X } from "lucide-react";
import { Progress } from "@/components/kit/page";
import { formatRub } from "@/lib/money";
import { crossSell, upsell, type CoStats, type Hint, type ProductLite } from "@/lib/pos/insights";
import { cn } from "@/lib/utils";
import type { PosGroup, PosProduct, Shift } from "../lib";

export interface PersonalRevenue {
  shiftId: string | null;
  shiftNumber: number | null;
  shiftKop: number;
  shiftReceipts: number;
  shiftAverageKop: number;
  shiftRefundsKop: number;
  todayKop: number;
  todayReceipts: number;
  todayAverageKop: number;
  weekKop: number;
  lastWeekKop: number;
  targetKop: number;
  targetExplain: string | null;
  coldStart: boolean;
}

export interface OutletRevenue {
  todayKop: number;
  weekKop: number;
  lastWeekKop: number;
  receiptsToday: number;
  averageKop: number;
  targetKop: number;
  targetAuto: boolean;
}

export interface Insights {
  scope: "personal" | "outlet";
  mine: PersonalRevenue;
  /** Общие итоги точки. Есть только у ролей с правом pos.outletStats — у продавца поля нет. */
  outlet?: OutletRevenue;
  coStats: CoStats; popular: Hint[]; push: Hint[]; low: Hint[]; closeHour: number; generatedAt: string;
}

const KIND: Record<Hint["kind"], { icon: typeof Sparkles; label: string; cls: string }> = {
  cross: { icon: Sparkles, label: "К чеку", cls: "text-olive" },
  upsell: { icon: ArrowUpRight, label: "Больше", cls: "text-olive" },
  popular: { icon: Flame, label: "Сейчас берут", cls: "text-warning" },
  push: { icon: Clock, label: "До закрытия", cls: "text-warning" },
  low: { icon: AlertTriangle, label: "Заканчивается", cls: "text-destructive" },
};

const DISMISS_KEY = () => `hos_pos_dismissed:${new Date().toISOString().slice(0, 10)}`;

function Kpi({ label, value, hint, children }: { label: string; value: string; hint?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="min-w-[9.5rem] flex-1 rounded-xl border bg-card px-3 py-2">
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div className="num text-base font-semibold leading-6">{value}</div>
      {hint && <div className="truncate text-[11px] text-muted-foreground">{hint}</div>}
      {children}
    </div>
  );
}

function receiptsHint(count: number, averageKop: number, refundsKop = 0) {
  const base = `${count} чек. · средний ${formatRub(averageKop)}`;
  return refundsKop > 0 ? `${base} · возвраты ${formatRub(refundsKop)}` : base;
}

function weekHint(weekKop: number, lastWeekKop: number) {
  if (lastWeekKop <= 0) return "Нет данных за прошлую";
  const diff = Math.round(((weekKop - lastWeekKop) / lastWeekKop) * 100);
  return <span className={cn(diff >= 0 ? "text-olive" : "text-destructive")}>{diff >= 0 ? "+" : "−"}{Math.abs(diff)}% к прошлой неделе</span>;
}

function PersonalCards({ mine }: { mine: PersonalRevenue }) {
  const plan = mine.targetKop > 0 ? Math.round((mine.todayKop / mine.targetKop) * 100) : null;
  return (
    <>
      <Kpi
        label={mine.shiftNumber != null ? `Моя смена №${mine.shiftNumber}` : "Моя смена"}
        value={formatRub(mine.shiftKop)}
        hint={mine.shiftId ? receiptsHint(mine.shiftReceipts, mine.shiftAverageKop, mine.shiftRefundsKop) : "Откройте смену — счёт начнётся с нуля"}
      />
      <Kpi
        label="Моя цель на день"
        value={plan === null ? "Не задана" : `${plan}%`}
        hint={plan === null ? (mine.targetExplain ?? "Норма ещё не задана") : `${formatRub(mine.todayKop)} из ${formatRub(mine.targetKop)} за сегодня`}
      >
        {plan !== null && <div className="mt-1"><Progress value={Math.min(plan, 100)} tone={plan >= 100 ? "olive" : plan >= 60 ? "warning" : "danger"} /></div>}
      </Kpi>
      <Kpi label="Моя неделя" value={formatRub(mine.weekKop)} hint={weekHint(mine.weekKop, mine.lastWeekKop)} />
    </>
  );
}

function OutletCards({ outlet, mine, shift }: { outlet: OutletRevenue; mine: PersonalRevenue; shift: Shift | null }) {
  const plan = outlet.targetKop > 0 ? Math.round((outlet.todayKop / outlet.targetKop) * 100) : null;
  return (
    <>
      <Kpi label="Сегодня" value={formatRub(outlet.todayKop)} hint={`${outlet.receiptsToday} чек. · средний ${formatRub(outlet.averageKop)}`} />
      <Kpi label="Эта неделя" value={formatRub(outlet.weekKop)} hint={weekHint(outlet.weekKop, outlet.lastWeekKop)} />
      <Kpi label={`План дня${outlet.targetAuto ? " (авто)" : ""}`} value={plan === null ? "Не задан" : `${plan}%`} hint={plan === null ? "Задайте в настройках ККТ" : `${formatRub(outlet.todayKop)} из ${formatRub(outlet.targetKop)}`}>
        {plan !== null && <div className="mt-1"><Progress value={Math.min(plan, 100)} tone={plan >= 100 ? "olive" : plan >= 60 ? "warning" : "danger"} /></div>}
      </Kpi>
      <Kpi
        label={mine.shiftNumber != null ? `Моя смена №${mine.shiftNumber}` : "Моя смена"}
        value={formatRub(mine.shiftKop)}
        hint={mine.shiftId ? receiptsHint(mine.shiftReceipts, mine.shiftAverageKop, mine.shiftRefundsKop) : "Смена не открыта"}
      />
      {shift && (
        <Kpi
          label={`Касса, смена №${shift.number}`}
          value={formatRub(shift.totals.netKop)}
          hint={`${shift.totals.salesCount} чек. · средний ${formatRub(shift.totals.averageKop)}`}
        />
      )}
    </>
  );
}

/** Помощник продавца: личные показатели смены у кассира, итоги точки — только у руководителя. Любую подсказку можно скрыть, «+» добавляет товар в чек. */
export function SmartPanel({ insights, products, groups, cartIds, shift, onAdd }: { insights: Insights | null; products: PosProduct[]; groups: PosGroup[]; cartIds: string[]; shift: Shift | null; onAdd: (p: PosProduct) => void }) {
  // На телефоне по умолчанию свёрнут в одну строку (иначе товары уходят за экран), на ПК — развёрнут; выбор запоминается.
  const [open, setOpen] = useState(() => {
    if (typeof window === "undefined") return true;
    const saved = window.localStorage.getItem("hos_pos_smart");
    return saved ? saved !== "0" : window.innerWidth >= 640;
  });
  // Руководитель может переключить карточки с итогов точки на свои. У продавца переключателя нет.
  const [view, setView] = useState<"outlet" | "mine">("outlet");
  const [dismissed, setDismissed] = useState<Set<string>>(() => {
    if (typeof window === "undefined") return new Set();
    try { return new Set(JSON.parse(window.sessionStorage.getItem(DISMISS_KEY()) ?? "[]") as string[]); } catch { return new Set(); }
  });
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const lite: ProductLite[] = useMemo(() => {
    const gn = new Map(groups.map((g) => [g.id, g.name]));
    return products.map((p) => ({ id: p.id, name: p.name, groupId: p.groupId, groupName: p.groupId ? gn.get(p.groupId) ?? null : null, priceKop: p.priceKop, isWeighted: p.isWeighted }));
  }, [products, groups]);

  const hints = useMemo(() => {
    if (!insights) return [];
    const cart = cartIds.length ? [...upsell(cartIds, lite), ...crossSell(cartIds, insights.coStats, lite)] : [];
    const all = [...cart, ...insights.low.slice(0, 2), ...insights.push, ...(cartIds.length ? [] : insights.popular), ...insights.low.slice(2)];
    const seen = new Set<string>();
    return all.filter((h) => {
      if (dismissed.has(h.id) || seen.has(h.id)) return false;
      if (h.productId && (!byId.has(h.productId) || (h.kind !== "low" && cartIds.includes(h.productId)))) return false;
      seen.add(h.id);
      return true;
    }).slice(0, 8);
  }, [insights, cartIds, lite, dismissed, byId]);

  function dismiss(id: string) {
    const next = new Set(dismissed).add(id);
    setDismissed(next);
    window.sessionStorage.setItem(DISMISS_KEY(), JSON.stringify([...next]));
  }
  function toggle() {
    setOpen(!open);
    window.localStorage.setItem("hos_pos_smart", open ? "0" : "1");
  }

  const showOutlet = insights?.scope === "outlet" && !!insights.outlet && view === "outlet";
  const mine = insights?.mine;
  const outlet = insights?.outlet;
  const personalPlan = mine && mine.targetKop > 0 ? Math.round((mine.todayKop / mine.targetKop) * 100) : null;
  const outletPlan = outlet && outlet.targetKop > 0 ? Math.round((outlet.todayKop / outlet.targetKop) * 100) : null;
  const collapsed = !mine ? "" : showOutlet && outlet
    ? `· сегодня ${formatRub(outlet.todayKop)}${outletPlan !== null ? ` · план ${outletPlan}%` : ""}`
    : `· смена ${formatRub(mine.shiftKop)}${personalPlan !== null ? ` · цель ${personalPlan}%` : ""}`;

  return (
    <div className="shrink-0 border-b bg-muted/30" data-testid="pos-smart">
      <button type="button" onClick={toggle} className="flex w-full items-center gap-2 px-2 py-1.5 text-left text-xs font-medium text-muted-foreground sm:px-3">
        <Lightbulb className="size-3.5 shrink-0" /> <span className="shrink-0">Помощник продавца</span>
        {!open && insights && <span className="num truncate font-normal">{collapsed}{hints.length ? ` · подсказок: ${hints.length}` : ""}</span>}
        <span className="ml-auto">{open ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}</span>
      </button>
      {open && (
        <div className="grid gap-2 px-2 pb-2 sm:px-3">
          {insights?.scope === "outlet" && insights.outlet && (
            <div className="flex gap-1" role="tablist" aria-label="Какие итоги показать">
              <button type="button" role="tab" aria-selected={view === "outlet"} onClick={() => setView("outlet")} className={cn("rounded-lg px-2 py-1 text-[11px] font-medium", view === "outlet" ? "bg-foreground text-background" : "bg-muted text-muted-foreground")}>Точка</button>
              <button type="button" role="tab" aria-selected={view === "mine"} onClick={() => setView("mine")} className={cn("rounded-lg px-2 py-1 text-[11px] font-medium", view === "mine" ? "bg-foreground text-background" : "bg-muted text-muted-foreground")}>Моя смена</button>
            </div>
          )}
          <div className="-mx-2 flex gap-2 overflow-x-auto px-2 sm:-mx-3 sm:px-3" data-testid="pos-smart-kpis">
            {!insights || !mine ? <div className="h-[60px] flex-1 animate-pulse rounded-xl bg-muted" /> : showOutlet && outlet ? (
              <OutletCards outlet={outlet} mine={mine} shift={shift} />
            ) : (
              <PersonalCards mine={mine} />
            )}
          </div>
          {hints.length > 0 && (
            <div className="-mx-2 flex gap-2 overflow-x-auto px-2 pb-0.5 sm:-mx-3 sm:px-3" aria-label="Подсказки">
              {hints.map((h) => {
                const k = KIND[h.kind];
                const p = h.productId ? byId.get(h.productId) : null;
                return (
                  <div key={h.id} className="flex w-64 shrink-0 items-stretch gap-2 rounded-xl border bg-card p-2">
                    <button type="button" disabled={!p} onClick={() => p && onAdd(p)} className="flex min-w-0 flex-1 items-start gap-2 text-left disabled:cursor-default">
                      <k.icon className={cn("mt-0.5 size-4 shrink-0", k.cls)} />
                      <span className="min-w-0">
                        <span className="block text-[11px] text-muted-foreground">{k.label}{p ? ` · ${formatRub(p.priceKop)}${p.isWeighted ? "/кг" : ""}` : ""}</span>
                        <span className="block truncate text-sm font-medium">{h.title}</span>
                        <span className="line-clamp-2 text-[11px] leading-snug text-muted-foreground">{h.reason}</span>
                      </span>
                    </button>
                    <div className="flex shrink-0 flex-col justify-between">
                      <button type="button" onClick={() => dismiss(h.id)} className="rounded-md p-0.5 text-muted-foreground hover:bg-muted" aria-label="Скрыть подсказку"><X className="size-3.5" /></button>
                      {p && <button type="button" onClick={() => onAdd(p)} className="rounded-lg bg-foreground p-1 text-background" aria-label={`Добавить ${p.name}`}><Plus className="size-4" /></button>}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
