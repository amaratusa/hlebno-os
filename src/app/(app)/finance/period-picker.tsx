"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export function PeriodPicker({ from, to }: { from: string; to: string }) {
  const router = useRouter();
  const sp = useSearchParams();
  const [f, setF] = useState(from);
  const [t, setT] = useState(to);
  function apply() {
    const p = new URLSearchParams(sp.toString());
    p.set("from", f);
    p.set("to", t);
    router.push(`?${p.toString()}`);
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Input type="date" value={f} onChange={(e) => setF(e.target.value)} className="h-8 w-[136px]" aria-label="С даты" />
      <span className="text-muted-foreground">—</span>
      <Input type="date" value={t} onChange={(e) => setT(e.target.value)} className="h-8 w-[136px]" aria-label="По дату" />
      <Button size="sm" variant="outline" onClick={apply}>Показать</Button>
    </div>
  );
}
