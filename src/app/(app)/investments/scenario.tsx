"use client";

import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { allocate, paybackMonths } from "@/lib/calc/investments";
import { formatBp, formatRub, parseRubles } from "@/lib/money";

export function Scenario({ participants }: { participants: { id: string; name: string; shareBp: number | null }[] }) {
  const [invested, setInvested] = useState("");
  const [monthly, setMonthly] = useState("");
  const [distribute, setDistribute] = useState("");
  const inv = parseRubles(invested);
  const mon = parseRubles(monthly);
  const dist = parseRubles(distribute);
  const payback = inv != null && mon != null ? paybackMonths(inv, mon) : undefined;
  const withShares = participants.filter((p) => p.shareBp != null && p.shareBp > 0);
  const sharesKnown = withShares.length > 0 && withShares.length === participants.length;
  const alloc = useMemo(
    () => (dist != null && dist > 0 && sharesKnown ? allocate(dist, withShares.map((p) => ({ id: p.id, weight: p.shareBp! }))) : []),
    [dist, sharesKnown, withShares],
  );
  return (
    <div className="space-y-4 text-sm">
      <div className="space-y-3">
        <div className="font-medium">Окупаемость</div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5"><Label htmlFor="sc-inv">Вложено, ₽</Label><Input id="sc-inv" inputMode="decimal" value={invested} onChange={(e) => setInvested(e.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor="sc-mon">Возврат в месяц, ₽</Label><Input id="sc-mon" inputMode="decimal" value={monthly} onChange={(e) => setMonthly(e.target.value)} /></div>
        </div>
        <div className="rounded-lg bg-muted/60 p-3">
          {payback === undefined ? <span className="text-muted-foreground">Введите обе суммы.</span>
            : payback === null ? <span>При нулевом возврате вложения не окупаются.</span>
            : <span>Срок окупаемости: <b className="num">{payback}</b> мес. (≈ {(payback / 12).toLocaleString("ru-RU", { maximumFractionDigits: 1 })} г.)</span>}
        </div>
      </div>
      <div className="space-y-3 border-t pt-4">
        <div className="font-medium">Распределение прибыли по долям</div>
        <div className="space-y-1.5"><Label htmlFor="sc-dist">Сумма к распределению, ₽</Label><Input id="sc-dist" inputMode="decimal" value={distribute} onChange={(e) => setDistribute(e.target.value)} /></div>
        {!sharesKnown ? (
          <p className="rounded-lg bg-muted/60 p-3 text-muted-foreground">Расчёт по долям недоступен: доли определены не у всех участников. Внесите согласованные доли.</p>
        ) : alloc.length > 0 ? (
          <ul className="divide-y rounded-lg border">
            {alloc.map((a) => {
              const p = withShares.find((x) => x.id === a.id)!;
              return <li key={a.id} className="flex justify-between px-3 py-2"><span>{p.name} <span className="text-muted-foreground">({formatBp(p.shareBp!)})</span></span><span className="num font-medium">{formatRub(a.amountKop)}</span></li>;
            })}
          </ul>
        ) : null}
        <p className="text-xs text-muted-foreground">Это расчёт, а не решение о выплате. Распределение прибыли ООО утверждает общее собрание участников.</p>
      </div>
    </div>
  );
}
