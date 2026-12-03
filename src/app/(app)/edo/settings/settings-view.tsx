"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { PageHeader, Pill, Section } from "@/components/kit/page";
import { api } from "@/lib/api-client";
import { EmulatorBanner } from "../emulator-banner";

interface Adapter { id: string; title: string; emulated: boolean; selectable: boolean; status: { state: string; message: string } }
interface Settings { operator: string; vatInCost: boolean; adapters: Adapter[] }

const STATE: Record<string, { label: string; tone: "olive" | "warning" | "neutral" | "danger" }> = {
  READY: { label: "Готов", tone: "olive" }, NOT_CONFIGURED: { label: "Не настроен", tone: "warning" }, NOT_IMPLEMENTED: { label: "Не реализован", tone: "neutral" }, ERROR: { label: "Ошибка", tone: "danger" },
};

export function EdoSettingsView({ settings }: { settings: Settings }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const patch = async (body: object, msg: string) => {
    setBusy(true);
    try { await api("PATCH", "/edo/settings", body); toast.success(msg); router.refresh(); } catch (e) { toast.error(e instanceof Error ? e.message : "Ошибка"); } finally { setBusy(false); }
  };
  return (
    <>
      <PageHeader title="ЭДО: настройки" description="Оператор электронного документооборота и правила учёта." />
      {settings.operator === "EMULATOR" && <EmulatorBanner />}
      <div className="grid gap-4 lg:grid-cols-2">
        <Section padded title="Оператор" description="Сейчас работает только эмулятор. Диадок и СБИС подключатся адаптерами после регистрации у оператора и получения КЭП.">
          <ul className="divide-y">
            {settings.adapters.map((a) => {
              const st = STATE[a.status.state] ?? STATE.ERROR;
              const current = a.id === settings.operator;
              return (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-sm font-medium">{a.title}{a.emulated && <Pill tone="warning">эмуляция</Pill>}{current && <Pill tone="olive">выбран</Pill>}</div>
                    <div className="mt-0.5 text-xs text-muted-foreground">{a.status.message}</div>
                  </div>
                  <div className="flex items-center gap-2"><Pill tone={st.tone}>{st.label}</Pill>
                    {!current && <Button size="sm" variant="outline" disabled={!a.selectable || busy} onClick={() => patch({ operator: a.id }, `Оператор: ${a.title}`)}>Выбрать</Button>}
                  </div>
                </li>
              );
            })}
          </ul>
        </Section>
        <Section padded title="Учёт" description="Как цена из УПД попадает в себестоимость позиций склада.">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0"><Label htmlFor="vat">НДС входит в себестоимость</Label>
              <p className="mt-1 text-xs text-muted-foreground">Включено — берём цену с НДС (так учитывает ООО на УСН без вычета НДС). Выключите, если организация на ОСНО и принимает НДС к вычету. Решение за бухгалтером.</p></div>
            <Switch id="vat" checked={settings.vatInCost} disabled={busy} onCheckedChange={(v) => patch({ vatInCost: v }, v ? "НДС входит в себестоимость" : "Себестоимость без НДС")} />
          </div>
        </Section>
      </div>
    </>
  );
}
