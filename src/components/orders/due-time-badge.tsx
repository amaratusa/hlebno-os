"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Clock } from "lucide-react";
import { Pill } from "@/components/kit/page";

const MSK_TZ = "Europe/Moscow";

function mskDateKey(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: MSK_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

function mskTime(d: Date): string {
  return d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: MSK_TZ });
}

function dayPrefix(due: Date, now: Date): string {
  const dueKey = mskDateKey(due);
  const todayKey = mskDateKey(now);
  if (dueKey === todayKey) return "";
  const tomorrow = new Date(now.getTime() + 86400_000);
  if (dueKey === mskDateKey(tomorrow)) return "Завтра ";
  return due.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", timeZone: MSK_TZ }) + " ";
}

function fmtDuration(totalMin: number): string {
  const m = Math.max(1, Math.round(totalMin));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  if (h > 0 && rem > 0) return `${h} ч ${rem} м`;
  if (h > 0) return `${h} ч`;
  return `${m} мин`;
}

export interface DueTimeBadgeProps {
  dueAt: string | null | undefined;
  status: string;
  isDelivery?: boolean;
  needsKitchen?: boolean;
  variant?: "compact" | "banner";
}

export function DueTimeBadge({
  dueAt,
  status,
  isDelivery = false,
  needsKitchen = false,
  variant = "compact",
}: DueTimeBadgeProps) {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!dueAt || status === "DONE" || status === "CANCELLED") return;
    const t = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(t);
  }, [dueAt, status]);

  if (!dueAt) return null;
  const due = new Date(dueAt);
  if (Number.isNaN(due.getTime())) return null;

  const now = new Date(nowMs);
  const leadMinutes = needsKitchen ? 45 : 30;
  const dueMs = due.getTime();
  const startMs = dueMs - leadMinutes * 60_000;
  const startDate = new Date(startMs);
  const pref = dayPrefix(due, now);
  const dueHHMM = mskTime(due);
  const startHHMM = mskTime(startDate);
  const closed = status === "DONE" || status === "CANCELLED";

  if (closed) {
    if (variant === "banner") {
      return (
        <div className="mb-4 flex items-center gap-2 rounded-xl border bg-muted/40 px-4 py-2.5 text-sm text-muted-foreground">
          <Clock className="h-4 w-4 shrink-0" />
          <span>Ко времени: <b className="text-foreground">{pref}{dueHHMM} МСК</b></span>
        </div>
      );
    }
    return <span className="num text-xs text-muted-foreground">К {pref}{dueHHMM}</span>;
  }

  if (status === "READY" && !isDelivery) {
    if (variant === "banner") {
      return (
        <div className="mb-4 flex items-start gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700 dark:text-emerald-400" />
          <div>
            <div className="font-semibold text-emerald-900 dark:text-emerald-200">
              Готов · клиент придёт к {pref}{dueHHMM}
            </div>
            <div className="text-xs text-muted-foreground">Заказ собран и ждёт выдачи в пекарне.</div>
          </div>
        </div>
      );
    }
    return <Pill tone="olive">Готов · к {pref}{dueHHMM}</Pill>;
  }

  if (nowMs > dueMs) {
    const lateMin = (nowMs - dueMs) / 60_000;
    if (variant === "banner") {
      return (
        <div className="mb-4 flex items-start gap-3 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
          <div>
            <div className="font-semibold text-destructive">
              Опоздание {fmtDuration(lateMin)} · было к {dueHHMM}
            </div>
            <div className="text-xs text-muted-foreground">Соберите и выдайте заказ как можно быстрее.</div>
          </div>
        </div>
      );
    }
    return <Pill tone="danger">Опоздание {fmtDuration(lateMin)} · к {dueHHMM}</Pill>;
  }

  if (nowMs >= startMs) {
    const leftMin = (dueMs - nowMs) / 60_000;
    if (variant === "banner") {
      return (
        <div className="mb-4 flex items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm">
          <Clock className="mt-0.5 h-5 w-5 shrink-0 text-amber-700 dark:text-amber-400" />
          <div>
            <div className="font-semibold text-amber-900 dark:text-amber-200">
              Пора собирать · к {pref}{dueHHMM} (осталось {fmtDuration(leftMin)})
            </div>
            <div className="text-xs text-muted-foreground">
              {isDelivery ? "Начинайте сборку, чтобы успеть передать курьеру вовремя." : "Начинайте сборку, чтобы заказ был свежим к приходу гостя."}
            </div>
          </div>
        </div>
      );
    }
    return <Pill tone="warning">Пора собирать · к {dueHHMM} ({fmtDuration(leftMin)})</Pill>;
  }

  // Deferred: now < dueAt - leadMinutes
  const untilStartMin = (startMs - nowMs) / 60_000;
  if (variant === "banner") {
    return (
      <div className="mb-4 flex items-start gap-3 rounded-xl border border-sky-500/35 bg-sky-500/10 px-4 py-3 text-sm">
        <Clock className="mt-0.5 h-5 w-5 shrink-0 text-sky-700 dark:text-sky-400" />
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-sky-950 dark:text-sky-100">Ко времени {pref}{dueHHMM}</span>
            <Pill tone="info">Начать сборку в {startHHMM} · через {fmtDuration(untilStartMin)}</Pill>
          </div>
          <div className="text-xs text-muted-foreground">
            {isDelivery
              ? `Отложенная доставка: не собирайте заранее, начните в ${startHHMM} (за ${leadMinutes} мин), чтобы выпечка осталась свежей и тёплой.`
              : `Отложенный самовывоз: не собирайте заранее, начните в ${startHHMM} (за ${leadMinutes} мин), чтобы хлеб остался свежим и тёплым.`}
          </div>
        </div>
      </div>
    );
  }
  return (
    <Pill tone="info">
      К {pref}{dueHHMM} · сборка в {startHHMM} (через {fmtDuration(untilStartMin)})
    </Pill>
  );
}
