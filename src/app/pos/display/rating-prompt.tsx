"use client";

import { useEffect, useRef, useState } from "react";
import { RATING_FACES } from "@/lib/pos/display-content";
import { cn } from "@/lib/utils";
import type { DisplayAuth } from "./idle-slides";

const RATED_KEY = (receiptId: string) => `hos_rated:${receiptId}`;

/** После оплаты: «Как вам покупка?» со смайликами. Сам исчезает через ratingSeconds, тап сохраняет оценку на чек. */
export function RatingPrompt({ receiptId, scale, seconds, auth, onDone }: { receiptId: string; scale: 3 | 5; seconds: number; auth: DisplayAuth; onDone?: () => void }) {
  const [phase, setPhase] = useState<"ask" | "thanks" | "gone">("ask");
  const [picked, setPicked] = useState<number | null>(null);
  const [left, setLeft] = useState(seconds);
  const done = useRef(onDone);
  useEffect(() => { done.current = onDone; }, [onDone]);
  useEffect(() => {
    if (!window.sessionStorage.getItem(RATED_KEY(receiptId))) return;
    const t = window.setTimeout(() => setPhase("gone"), 0);
    return () => window.clearTimeout(t);
  }, [receiptId]);

  useEffect(() => {
    if (phase !== "ask") return;
    const t = window.setInterval(() => setLeft((x) => x - 1), 1000);
    return () => window.clearInterval(t);
  }, [phase]);
  useEffect(() => {
    if (phase === "ask" && left <= 0) { const t = window.setTimeout(() => { setPhase("gone"); done.current?.(); }, 0); return () => window.clearTimeout(t); }
  }, [phase, left]);
  useEffect(() => {
    if (phase !== "thanks") return;
    const t = window.setTimeout(() => { setPhase("gone"); done.current?.(); }, 3000);
    return () => window.clearTimeout(t);
  }, [phase]);

  async function pick(score: number) {
    if (picked != null) return;
    setPicked(score);
    window.sessionStorage.setItem(RATED_KEY(receiptId), "1");
    setPhase("thanks");
    try {
      await fetch("/api/v1/pos/display/rate", {
        method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store",
        body: JSON.stringify({ ...(auth.token ? { token: auth.token } : { terminalKey: auth.terminalKey }), receiptId, score }),
      });
    } catch { /* оценка необязательна: сеть пропала — экран не ломаем */ }
  }

  if (phase === "gone") return null;
  const faces = RATING_FACES[scale];
  return (
    <div className="w-full max-w-[min(92vw,56rem)] rounded-3xl border bg-card p-[3vmin] text-center shadow-sm animate-in fade-in zoom-in-95 duration-500" data-testid="rating-prompt">
      {phase === "thanks" ? (
        <div className="grid min-h-[22vmin] place-items-center gap-2 py-4">
          <div className="text-[clamp(3rem,10vmin,7rem)]" aria-hidden>{faces.find((f) => f.score === picked)?.face}</div>
          <div className="text-[clamp(1.5rem,4vmin,3rem)] font-semibold">Спасибо за оценку!</div>
        </div>
      ) : (
        <>
          <div className="text-[clamp(1.5rem,4vmin,3rem)] font-semibold">Как вам покупка?</div>
          <div className="mt-[2.4vmin] flex items-start justify-center gap-[1.6vmin]">
            {faces.map((f) => (
              <button key={f.score} type="button" onClick={() => void pick(f.score)} aria-label={`${f.label}: ${f.score} из ${scale}`}
                className={cn("flex min-w-0 flex-1 touch-manipulation flex-col items-center gap-1 rounded-2xl border bg-background px-1 py-[1.6vmin] transition active:scale-95 hover:bg-accent", scale === 3 ? "max-w-[14rem]" : "max-w-[10rem]")}>
                <span className="text-[clamp(2.75rem,9vmin,6rem)] leading-none" aria-hidden>{f.face}</span>
                <span className="text-[clamp(0.7rem,1.7vmin,1.1rem)] text-muted-foreground">{f.label}</span>
              </button>
            ))}
          </div>
          <div className="mt-[2.2vmin] h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
            <div className="h-full origin-left rounded-full bg-olive transition-[width] duration-1000 ease-linear" style={{ width: `${Math.max(0, (left / seconds) * 100)}%` }} />
          </div>
        </>
      )}
    </div>
  );
}
