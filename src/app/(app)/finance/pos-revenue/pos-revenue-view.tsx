"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Save, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PageHeader, Section } from "@/components/kit/page";
import { api } from "@/lib/api-client";
import { formatRub } from "@/lib/money";
import { ACCOUNT_TYPE_LABELS, POS_FINANCE_MODE_LABELS } from "@/lib/labels";

interface Account { id: string; name: string; type: keyof typeof ACCOUNT_TYPE_LABELS; legalEntityId: string; outletId: string | null }
interface Outlet { id: string; name: string; legalEntityId: string }
interface Settings {
  outletId: string; mode: "SHIFT" | "DAY"; enabled: boolean;
  cashAccountId: string; cardAccountId: string; safeAccountId: string | null;
}
interface Posted { outletId: string | null; source: string; count: number; amountKop: number }
interface Data {
  outlets: Outlet[];
  accounts: Account[];
  settings: Settings[];
  closedShifts: Record<string, number>;
  posted: Posted[];
}

export function PosRevenueView({ data, canEdit }: { data: Data; canEdit: boolean }) {
  const byOutlet = useMemo(() => Object.fromEntries(data.settings.map((s) => [s.outletId, s])), [data.settings]);
  const [forms, setForms] = useState<Record<string, Settings>>(() =>
    Object.fromEntries(data.outlets.map((o) => {
      const s = byOutlet[o.id];
      const acc = data.accounts.filter((a) => a.legalEntityId === o.legalEntityId);
      const cash = s?.cashAccountId ?? acc.find((a) => a.type === "CASH" && a.outletId === o.id)?.id ?? acc.find((a) => a.type === "CASH")?.id ?? "";
      const card = s?.cardAccountId ?? acc.find((a) => a.type === "BANK")?.id ?? "";
      const safe = s?.safeAccountId ?? acc.find((a) => a.type === "CASH" && a.id !== cash)?.id ?? null;
      return [o.id, { outletId: o.id, mode: s?.mode ?? "SHIFT", enabled: s?.enabled ?? true, cashAccountId: cash, cardAccountId: card, safeAccountId: safe }];
    })),
  );
  const [busy, setBusy] = useState<string | null>(null);

  function accs(legalEntityId: string) {
    return data.accounts.filter((a) => a.legalEntityId === legalEntityId);
  }

  async function save(outletId: string) {
    const f = forms[outletId];
    if (!f.cashAccountId || !f.cardAccountId) return toast.error("Выберите счета для наличных и эквайринга");
    setBusy(outletId);
    try {
      await api("PATCH", "/finance/pos-revenue", f);
      toast.success("Настройки сохранены");
    } catch (e) { toast.error(e instanceof Error ? e.message : "Ошибка"); }
    finally { setBusy(null); }
  }

  async function backfill(outletId?: string) {
    setBusy(outletId ?? "all");
    try {
      const r = await api<{ summary: { posted: number; cancelled: number; shifts: number }[] }>("POST", "/finance/pos-revenue/backfill", { outletId });
      const posted = r.summary.reduce((s, x) => s + x.posted, 0);
      const shifts = r.summary.reduce((s, x) => s + x.shifts, 0);
      toast.success(`Перенесено: ${posted} проводок по ${shifts} сменам`);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Ошибка"); }
    finally { setBusy(null); }
  }

  return (
    <>
      <PageHeader
        title="Выручка кассы"
        description="При закрытии смены (Z-отчёт) чистая выручка сама попадает в финансы и в отчёт о прибыли: наличные — на кассу точки, карта — на расчётный счёт. Внесения и изъятия идут переводами, не доходом. Сейчас выбран режим «по сменам»; бухгалтер позже может переключить на «по дням»."
        actions={canEdit && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void backfill()}><RefreshCw /> Перенести уже закрытые смены</Button>}
      />
      <Section>
        <div className="divide-y">
          {data.outlets.map((o) => {
            const f = forms[o.id];
            const list = accs(o.legalEntityId);
            const posted = data.posted.filter((p) => p.outletId === o.id);
            const postedSum = posted.reduce((s, p) => s + p.amountKop, 0);
            const set = (patch: Partial<Settings>) => setForms((s) => ({ ...s, [o.id]: { ...s[o.id], ...patch } }));
            return (
              <div key={o.id} className="grid gap-3 p-4 lg:grid-cols-[minmax(0,1fr)_1fr_1fr_1fr_auto] lg:items-end">
                <div className="min-w-0">
                  <div className="font-medium">{o.name}</div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    Закрытых смен: {data.closedShifts[o.id] ?? 0}
                    {postedSum ? ` · уже в финансах: ${formatRub(postedSum)}` : " · выручка ещё не перенесена"}
                  </div>
                  <label className="mt-2 flex items-center gap-2 text-sm">
                    <Switch checked={f.enabled} onCheckedChange={(v) => set({ enabled: v })} disabled={!canEdit} />
                    Переносить автоматически
                  </label>
                </div>
                <label className="grid gap-1 text-sm">
                  <span className="text-muted-foreground">Режим</span>
                  <Select value={f.mode} onValueChange={(v) => set({ mode: v as "SHIFT" | "DAY" })} disabled={!canEdit}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="SHIFT">{POS_FINANCE_MODE_LABELS.SHIFT}</SelectItem>
                      <SelectItem value="DAY">{POS_FINANCE_MODE_LABELS.DAY}</SelectItem>
                    </SelectContent>
                  </Select>
                </label>
                <label className="grid gap-1 text-sm">
                  <span className="text-muted-foreground">Счёт наличных</span>
                  <Select value={f.cashAccountId} onValueChange={(v) => set({ cashAccountId: v })} disabled={!canEdit}>
                    <SelectTrigger><SelectValue placeholder="Выберите счёт" /></SelectTrigger>
                    <SelectContent>{list.map((a) => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}</SelectContent>
                  </Select>
                </label>
                <label className="grid gap-1 text-sm">
                  <span className="text-muted-foreground">Счёт эквайринга</span>
                  <Select value={f.cardAccountId} onValueChange={(v) => set({ cardAccountId: v })} disabled={!canEdit}>
                    <SelectTrigger><SelectValue placeholder="Выберите счёт" /></SelectTrigger>
                    <SelectContent>{list.map((a) => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}</SelectContent>
                  </Select>
                </label>
                <div className="grid gap-2 sm:grid-cols-2 lg:col-span-5 lg:grid-cols-[1fr_auto_auto]">
                  <label className="grid gap-1 text-sm">
                    <span className="text-muted-foreground">Сейф / счёт для внесений и изъятий</span>
                    <Select value={f.safeAccountId ?? "__none"} onValueChange={(v) => set({ safeAccountId: v === "__none" ? null : v })} disabled={!canEdit}>
                      <SelectTrigger><SelectValue placeholder="Не выбран" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none">Не переносить внесения и изъятия</SelectItem>
                        {list.map((a) => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </label>
                  {canEdit && (
                    <>
                      <Button className="self-end" disabled={!!busy} onClick={() => void save(o.id)}><Save /> Сохранить</Button>
                      <Button className="self-end" variant="outline" disabled={!!busy} onClick={() => void backfill(o.id)}><RefreshCw /> Перенести смены точки</Button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
          {data.outlets.length === 0 && <p className="p-4 text-sm text-muted-foreground">Нет торговых точек.</p>}
        </div>
      </Section>
    </>
  );
}
