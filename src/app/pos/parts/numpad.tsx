"use client";

import { Delete } from "lucide-react";
import { cn } from "@/lib/utils";

/** Сенсорная цифровая клавиатура. decimals — сколько знаков после запятой разрешено (0 — только целые). */
export function Numpad({ value, onChange, decimals = 0, maxLength = 9, className, onEnter }: { value: string; onChange: (v: string) => void; decimals?: number; maxLength?: number; className?: string; onEnter?: () => void }) {
  function press(k: string) {
    if (k === "back") return onChange(value.slice(0, -1));
    if (k === "clear") return onChange("");
    if (k === ",") {
      if (!decimals || value.includes(",")) return;
      return onChange((value || "0") + ",");
    }
    const [, frac] = value.split(",");
    if (frac !== undefined && frac.length >= decimals) return;
    if (value.replace(",", "").length >= maxLength) return;
    onChange(value === "0" ? k : value + k);
  }
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", decimals ? "," : "clear", "0", "back"];
  return (
    <div className={cn("grid grid-cols-3 gap-2", className)} onKeyDown={(e) => { if (e.key === "Enter" && onEnter) onEnter(); }}>
      {keys.map((k) => (
        <button
          key={k}
          type="button"
          onClick={() => press(k)}
          className="flex h-14 items-center justify-center rounded-xl border bg-card text-xl font-medium tabular-nums transition-colors hover:bg-muted active:scale-[0.98] active:bg-muted"
          aria-label={k === "back" ? "Стереть" : k === "clear" ? "Очистить" : k}
        >
          {k === "back" ? <Delete className="size-5" /> : k === "clear" ? <span className="text-sm text-muted-foreground">C</span> : k}
        </button>
      ))}
    </div>
  );
}

/** Строка ввода в копейки: «1500,5» → 150050. */
export function inputToKop(v: string): number {
  if (!v) return 0;
  const [i, f = ""] = v.split(",");
  return Number(i || "0") * 100 + Number((f + "00").slice(0, 2));
}

export function kopToStr(kop: number): string {
  const r = Math.trunc(kop / 100), c = kop % 100;
  return c ? `${r},${String(c).padStart(2, "0")}` : String(r);
}
