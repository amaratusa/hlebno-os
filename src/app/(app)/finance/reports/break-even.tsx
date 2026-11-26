"use client";

import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { breakEvenRevenue } from "@/lib/calc/finance";
import { formatRub, parseRubles, kopToInput } from "@/lib/money";

export function BreakEven({ fixedDefaultKop, marginDefault }: { fixedDefaultKop: number; marginDefault: number | null }) {
  const [fixed, setFixed] = useState(fixedDefaultKop ? kopToInput(fixedDefaultKop) : "");
  const [margin, setMargin] = useState(marginDefault != null ? String(marginDefault) : "");
  const [days, setDays] = useState("30");
  const fixedKop = parseRubles(fixed);
  const m = Number(margin.replace(",", "."));
  const be = fixedKop != null ? breakEvenRevenue(fixedKop, m) : null;
  const d = Number(days);
  return (
    <div className="space-y-3 text-sm">
      <div className="grid grid-cols-2 gap-3">
        <div className="col-span-2 space-y-1.5">
          <Label htmlFor="be-fixed">Постоянные расходы за период, ₽</Label>
          <Input id="be-fixed" inputMode="decimal" value={fixed} onChange={(e) => setFixed(e.target.value)} placeholder="аренда, ФОТ, коммунальные…" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="be-margin">Маржинальность, %</Label>
          <Input id="be-margin" inputMode="decimal" value={margin} onChange={(e) => setMargin(e.target.value)} placeholder="напр. 60" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="be-days">Дней в периоде</Label>
          <Input id="be-days" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />
        </div>
      </div>
      <div className="rounded-lg bg-muted/60 p-3">
        {be == null ? (
          <span className="text-muted-foreground">Введите постоянные расходы и маржинальность (0–100%).</span>
        ) : (
          <>
            <div className="text-xs text-muted-foreground">Выручка безубыточности</div>
            <div className="num text-lg font-semibold">{formatRub(be)}</div>
            {d > 0 && <div className="num text-xs text-muted-foreground">≈ {formatRub(Math.ceil(be / d))} в день</div>}
          </>
        )}
      </div>
      <p className="text-xs text-muted-foreground">По умолчанию подставлены операционные расходы + ФОТ и валовая маржа из P&L за период, если данные есть.</p>
    </div>
  );
}
