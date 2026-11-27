"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Calculator, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Pill, Section } from "@/components/kit/page";
import { api, ApiError } from "@/lib/api-client";
import { AtolWebServerAdapter, FISCAL_MODE_LABELS, TAXATION_LABELS, VAT_LABELS, newId, type AtolSettings } from "@/lib/pos/fiscal";

type S = AtolSettings & { demo: boolean };

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="grid gap-1 text-sm">
      <span className="font-medium">{label}</span>
      {children}
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </label>
  );
}

const sel = "h-9 rounded-lg border bg-background px-2 text-sm";

/** Настройки ККТ АТОЛ для кассы. Секретов нет: только адрес веб-сервера АТОЛ на кассовом ПК и параметры чека. */
export function AtolCard({ initial }: { initial: S }) {
  const [s, setS] = useState<S>(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const set = <K extends keyof S>(k: K, v: S[K]) => setS((x) => ({ ...x, [k]: v }));

  async function save() {
    setBusy("save");
    try {
      const body: Partial<S> = { ...s };
      delete body.demo;
      await api("PATCH", "/pos/settings", body);
      toast.success("Настройки кассы сохранены");
    } catch (e) { toast.error(e instanceof ApiError ? e.message : "Ошибка"); } finally { setBusy(null); }
  }
  async function check() {
    setBusy("check");
    try {
      await new AtolWebServerAdapter({ ...s, timeoutMs: 15_000 }).execute({ id: newId(), kind: "deviceStatus" });
      toast.success("Веб-сервер АТОЛ ответил: касса на связи");
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(null); }
  }

  return (
    <Section padded className="md:col-span-2" title={<span id="atol" className="flex items-center gap-2"><Calculator className="size-4 text-muted-foreground" />Касса: ККТ АТОЛ</span>}
      actions={<Pill tone={s.mode === "emulator" ? "info" : "olive"}>{s.mode === "emulator" ? "Эмулятор" : "АТОЛ"}</Pill>}>
      <p className="text-sm">Чеки с <Link className="text-olive hover:underline" href="/pos">кассы</Link> пробиваются через «Веб-сервер ККТ» из Драйвера ДТО 10 АТОЛ на кассовом компьютере. Пока ККТ нет — работает эмулятор: чеки и смены записываются, но не фискальные.</p>
      {s.demo && <p className="mt-2 rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground">Демо-версия: касса всегда работает на эмуляторе, настройки менять нельзя.</p>}
      <div className="mt-4 grid gap-3 md:grid-cols-3">
        <Row label="Режим">
          <select className={sel} value={s.mode} onChange={(e) => set("mode", e.target.value as S["mode"])}>
            {Object.entries(FISCAL_MODE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Row>
        <Row label="Адрес веб-сервера АТОЛ" hint="На кассовом ПК обычно порт 16732. Для режима «в сети сервера» — адрес кассы в локальной сети.">
          <Input value={s.baseUrl} onChange={(e) => set("baseUrl", e.target.value)} className="h-9" disabled={s.mode === "emulator"} />
        </Row>
        <Row label="Система налогообложения">
          <select className={sel} value={s.taxationType} onChange={(e) => set("taxationType", e.target.value as S["taxationType"])}>
            {Object.entries(TAXATION_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Row>
        <Row label="НДС в позициях">
          <select className={sel} value={s.vat} onChange={(e) => set("vat", e.target.value as S["vat"])}>
            {Object.entries(VAT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Row>
        <Row label="Формат ФД">
          <select className={sel} value={s.ffd} onChange={(e) => set("ffd", e.target.value as S["ffd"])}>
            <option value="1.2">ФФД 1.2</option><option value="1.05">ФФД 1.05</option>
          </select>
        </Row>
        <Row label="ИНН кассира (необязательно)">
          <Input value={s.operatorInn} onChange={(e) => set("operatorInn", e.target.value.replace(/\D/g, "").slice(0, 12))} className="h-9" inputMode="numeric" />
        </Row>
        <Row label="Скидка без подтверждения, до %">
          <Input type="number" min={0} max={100} value={s.maxDiscountPercent} onChange={(e) => set("maxDiscountPercent", Math.max(0, Math.min(100, Number(e.target.value) || 0)))} className="h-9" />
        </Row>
        <Row label="Возврат без подтверждения, до ₽" hint="0 — каждый возврат подтверждает управляющий">
          <Input type="number" min={0} value={s.refundNoApprovalKop / 100} onChange={(e) => set("refundNoApprovalKop", Math.max(0, Math.round((Number(e.target.value) || 0) * 100)))} className="h-9" />
        </Row>
        <Row label="Точка закрывается в, ч" hint="Для подсказок «продать до закрытия»">
          <Input type="number" min={1} max={24} value={s.closeHour} onChange={(e) => set("closeHour", Math.max(1, Math.min(24, Number(e.target.value) || 21)))} className="h-9" />
        </Row>
        <Row label="План выручки на день, ₽" hint="0 — считать по прошлым неделям (+5%)">
          <Input type="number" min={0} value={s.dailyTargetKop / 100} onChange={(e) => set("dailyTargetKop", Math.max(0, Math.round((Number(e.target.value) || 0) * 100)))} className="h-9" />
        </Row>
        <label className="flex items-center gap-2 self-end pb-2 text-sm"><Checkbox checked={s.printPaper} onCheckedChange={(v) => set("printPaper", v === true)} /> Печатать бумажный чек</label>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button size="sm" onClick={save} disabled={!!busy || s.demo}>{busy === "save" && <Loader2 className="animate-spin" />}Сохранить</Button>
        <Button size="sm" variant="outline" onClick={check} disabled={!!busy || s.mode === "emulator"}>{busy === "check" && <Loader2 className="animate-spin" />}Проверить связь с ККТ</Button>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">«Проверить связь» работает с того компьютера, к которому подключена касса: браузер обращается к веб-серверу АТОЛ на этом ПК. При первом обращении Chrome может спросить разрешение на доступ к устройствам в локальной сети — разрешите.</p>
    </Section>
  );
}
