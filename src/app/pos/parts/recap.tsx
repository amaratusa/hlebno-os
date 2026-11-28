"use client";

import { useEffect, useState } from "react";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatRub } from "@/lib/money";

export interface ShiftRecap {
  revenueKop: number; normKop: number | null; receipts: number; avgCheckKop: number; earnedKop: number;
  goals: { title: string; done: boolean; rewardKop: number; label: string }[];
  tip: string; text: string; usedModel: boolean; coldStart: boolean;
}

const AUTO_MS = 8_000;

/**
 * Короткий разбор после Z-отчёта: начислено за день, норма, цели и совет. Закрывается через 8 с или по «Понятно».
 * Показывается до возврата на экран входа / «Добро пожаловать», в том числе в режиме кассы точки.
 */
export function ShiftRecapCard({ recap, shiftNo, onDone }: { recap: ShiftRecap; shiftNo: number; onDone: () => void }) {
  const [left, setLeft] = useState(AUTO_MS);
  useEffect(() => {
    const t0 = Date.now();
    const t = setInterval(() => {
      const ms = Math.max(0, AUTO_MS - (Date.now() - t0));
      setLeft(ms);
      if (ms <= 0) { clearInterval(t); onDone(); }
    }, 200);
    return () => clearInterval(t);
  }, [onDone]);
  const done = recap.goals.filter((g) => g.done).length;
  const normPct = recap.normKop ? Math.round((recap.revenueKop / recap.normKop) * 100) : null;
  const tip = recap.tip || recap.text;
  return (
    <div className="fixed inset-0 z-[80] grid place-items-center bg-black/70 p-4" role="dialog" aria-modal="true" aria-labelledby="shift-recap-title" data-testid="shift-recap">
      <div className="w-full max-w-md rounded-2xl border bg-card p-5 text-card-foreground shadow-xl">
        <div className="flex items-center gap-2 text-base font-semibold" id="shift-recap-title">
          <Sparkles className="size-5 text-olive" aria-hidden /> Смена №{shiftNo} закрыта
        </div>
        <div className="mt-4 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-xl bg-muted/50 px-2 py-3">
            <div className="text-[11px] text-muted-foreground">Сегодня</div>
            <div className="num mt-0.5 text-lg font-semibold text-olive">{recap.earnedKop > 0 ? `+${formatRub(recap.earnedKop)}` : formatRub(0)}</div>
          </div>
          <div className="rounded-xl bg-muted/50 px-2 py-3">
            <div className="text-[11px] text-muted-foreground">Норма</div>
            <div className="num mt-0.5 text-lg font-semibold">{normPct === null ? "—" : `${normPct}%`}</div>
          </div>
          <div className="rounded-xl bg-muted/50 px-2 py-3">
            <div className="text-[11px] text-muted-foreground">Цели</div>
            <div className="num mt-0.5 text-lg font-semibold">{recap.goals.length ? `${done}/${recap.goals.length}` : "—"}</div>
          </div>
        </div>
        <p className="mt-2 text-center text-xs text-muted-foreground">Выручка {formatRub(recap.revenueKop)}{recap.receipts ? ` · ${recap.receipts} чек.` : ""}{recap.usedModel ? " · текст: ИИ" : ""}</p>
        {tip && (
          <p className="mt-3 rounded-xl border bg-muted/30 px-3 py-2 text-sm leading-snug">
            <span className="text-muted-foreground">Совет на завтра: </span>{tip}
          </p>
        )}
        <Button className="mt-5 h-12 w-full rounded-xl text-base" onClick={onDone}>Понятно</Button>
        <div className="mt-2 h-1 overflow-hidden rounded-full bg-muted" aria-hidden>
          <div className="h-full bg-olive transition-[width] duration-200" style={{ width: `${(left / AUTO_MS) * 100}%` }} />
        </div>
      </div>
    </div>
  );
}
