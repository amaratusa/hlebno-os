"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { PageHeader, Section } from "@/components/kit/page";
import { api } from "@/lib/api-client";
import { kopToInput, parseRubles } from "@/lib/money";

type Settings = {
  shiftEnabled: boolean; shiftKop: number; perOrderEnabled: boolean; perOrderKop: number;
  perKmEnabled: boolean; perKmKop: number; tipsEnabled: boolean; bonusesEnabled: boolean;
};

const empty: Settings = { shiftEnabled: false, shiftKop: 0, perOrderEnabled: false, perOrderKop: 0, perKmEnabled: false, perKmKop: 0, tipsEnabled: true, bonusesEnabled: true };

export function PaySettingsView({ outlets, canEdit }: { outlets: { value: string; label: string }[]; canEdit: boolean }) {
  const [outletId, setOutletId] = useState(outlets[0]?.value ?? "");
  const [s, setS] = useState<Settings>(empty);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!outletId) return;
    void api<{ settings: Settings }>("GET", `/delivery/pay-settings?outletId=${outletId}`).then((r) => setS({ ...empty, ...r.settings })).catch((e) => toast.error(e instanceof Error ? e.message : "Ошибка"));
  }, [outletId]);

  const save = async () => {
    setBusy(true);
    try {
      await api("PATCH", `/delivery/pay-settings/${outletId}`, s);
      toast.success("Схема оплаты сохранена");
    } catch (e) { toast.error(e instanceof Error ? e.message : "Ошибка"); }
    finally { setBusy(false); }
  };

  const money = (key: "shiftKop" | "perOrderKop" | "perKmKop", label: string, enabled: keyof Settings) => (
    <label className="flex flex-col gap-1 text-sm">
      <span className="flex items-center gap-2"><Checkbox checked={!!s[enabled]} onCheckedChange={(v) => setS({ ...s, [enabled]: !!v })} /> {label}</span>
      <Input disabled={!s[enabled] || !canEdit} value={kopToInput(s[key])} onChange={(e) => setS({ ...s, [key]: parseRubles(e.target.value) ?? 0 })} />
    </label>
  );

  return (
    <>
      <PageHeader title="Оплата курьеров" description="Схема задаётся отдельно для каждой точки: ставка за смену, за заказ, за километр, плюс чаевые и бонусы. Пока схема не выбрана, можно включить только нужные части." />
      <Section padded>
        <label className="text-sm">Точка
          <select className="mt-1 flex h-9 w-full max-w-md rounded-md border bg-background px-2 text-sm" value={outletId} onChange={(e) => setOutletId(e.target.value)}>
            {outlets.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          {money("shiftKop", "За смену, ₽", "shiftEnabled")}
          {money("perOrderKop", "За заказ, ₽", "perOrderEnabled")}
          {money("perKmKop", "За расчётный километр, ₽", "perKmEnabled")}
        </div>
        <div className="mt-4 flex flex-col gap-2 text-sm">
          <label className="flex items-center gap-2"><Checkbox checked={s.tipsEnabled} onCheckedChange={(v) => setS({ ...s, tipsEnabled: !!v })} /> Включить подтверждённые руководителем чаевые</label>
          <label className="flex items-center gap-2"><Checkbox checked={s.bonusesEnabled} onCheckedChange={(v) => setS({ ...s, bonusesEnabled: !!v })} /> Бонусы (в том числе «доставка вовремя»)</label>
        </div>
        {canEdit && <Button className="mt-4" size="sm" disabled={busy || !outletId} onClick={save}>Сохранить</Button>}
      </Section>
    </>
  );
}
