"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Sparkles } from "lucide-react";
import { GoalList, NormBar, rub0, type TodayView } from "@/components/earnings/parts";
import { uniqueLiveGoals } from "@/lib/calc/earnings";
import { api } from "@/lib/api-client";
import { cn } from "@/lib/utils";

/**
 * Персональный коуч в кассе: личная норма кассира и цели смены с живым прогрессом.
 * Показывает данные того, кто сейчас за кассой (вход по PIN). Без ссылок в кабинет — «Подробнее» открывает шторку.
 */
export function CoachStrip({ cashierId, refreshKey, onOpen }: { cashierId: string; refreshKey: unknown; onOpen?: () => void }) {
  const [today, setToday] = useState<TodayView | null>(null);
  const [note, setNote] = useState<string | null>(null);
  // На телефоне по умолчанию свёрнуто (одна строка), на кассе с большим экраном — развёрнуто; выбор запоминается.
  const [open, setOpen] = useState(() => {
    if (typeof window === "undefined") return true;
    const saved = window.localStorage.getItem("hos_pos_coach");
    return saved ? saved === "1" : window.innerWidth >= 640;
  });
  const seq = useRef(0);
  // Последний запрос побеждает: медленный старый ответ не перетирает свежий прогресс после продажи.
  const load = useCallback(() => {
    const n = ++seq.current;
    return api<{ today: TodayView | null; note?: string }>("GET", "/pos/coach").then((r) => { if (n !== seq.current) return; setToday(r.today); setNote(r.today ? null : r.note ?? null); }).catch(() => undefined);
  }, []);
  useEffect(() => {
    const first = setTimeout(() => void load(), 300);
    const t = setInterval(() => void load(), 45_000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [load, cashierId, refreshKey]);
  if (!today) {
    if (!note) return null;
    return (
      <div className="flex shrink-0 items-start gap-2 border-b bg-card/60 px-2 py-1.5 text-xs text-muted-foreground sm:px-3" data-testid="pos-coach-note">
        <Sparkles className="mt-0.5 size-3.5 shrink-0" aria-hidden /><span>{note}</span>
      </div>
    );
  }
  const goals = uniqueLiveGoals(today.goals.map((g) => ({ ...g, kind: g.kind ?? g.title })));
  const doneGoals = goals.filter((g) => g.status === "ACHIEVED" || (g.status === "ACTIVE" && g.progress?.done)).length;
  const toggle = () => { const v = !open; setOpen(v); try { window.localStorage.setItem("hos_pos_coach", v ? "1" : "0"); } catch { /* приватный режим */ } };
  const pct = today.normKop ? Math.min(100, Math.round((today.revenueKop / today.normKop) * 100)) : 0;
  return (
    <div className="shrink-0 border-b bg-card/60 px-2 py-2 sm:px-3" data-testid="pos-coach">
      <div className="flex items-center gap-2">
        <Sparkles className="size-4 shrink-0 text-olive" aria-hidden />
        <button type="button" onClick={toggle} className="flex min-w-0 flex-1 items-center gap-2 text-left" aria-expanded={open}>
          <span className="truncate text-[13px] font-medium">Моя норма и цели</span>
          <span className="num shrink-0 text-xs text-muted-foreground">{pct}% · цели {doneGoals}/{goals.length}{today.onCloseKop ? ` · +${rub0(today.onCloseKop)}` : ""}</span>
          {open ? <ChevronUp className="ml-auto size-4 shrink-0 text-muted-foreground" /> : <ChevronDown className="ml-auto size-4 shrink-0 text-muted-foreground" />}
        </button>
        {onOpen && <button type="button" onClick={onOpen} className="shrink-0 text-xs text-muted-foreground underline-offset-2 hover:underline">Подробнее</button>}
      </div>
      {open && (
        <div className={cn("mt-2 grid gap-3", goals.length && "md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]")}>
          <NormBar t={today} compact />
          {goals.length > 0 && <GoalList goals={today.goals} compact />}
        </div>
      )}
    </div>
  );
}
