"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Loader2, Plus, Save, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { PageHeader, Pill, Section } from "@/components/kit/page";
import { api, ApiError } from "@/lib/api-client";
import { QR_KINDS, QR_KIND_LABEL, isPlaceholderUrl, type DisplaySettings, type QrKind, type QrLink } from "@/lib/pos/display-content";

type Opt = { value: string; label: string };
export interface DisplaySettingsData { outletId: string; outletName: string; saved: boolean; settings: DisplaySettings }

const sel = "h-10 w-full rounded-lg border bg-background px-3 text-sm";
const err = (e: unknown) => toast.error(e instanceof ApiError ? e.message : "Ошибка");

function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-start justify-between gap-4 text-sm">
      <span className="grid gap-0.5"><span className="font-medium">{label}</span>{hint && <span className="text-xs text-muted-foreground">{hint}</span>}</span>
      <Switch checked={checked} onCheckedChange={onChange} />
    </label>
  );
}

function Num({ label, hint, value, min, max, onChange }: { label: string; hint?: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <label className="grid gap-1 text-sm">
      <span className="font-medium">{label}</span>
      <Input type="number" min={min} max={max} className="h-10 rounded-lg" value={value} onChange={(e) => onChange(Number(e.target.value))} />
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </label>
  );
}

/** Настройки экрана покупателя точки: что показывать без чека, подсказки, QR-ссылки и оценка покупки. */
export function DisplaySettingsView({ outlets, initial }: { outlets: Opt[]; initial: DisplaySettingsData | null }) {
  const [outletId, setOutletId] = useState(initial?.outletId ?? "");
  const [saved, setSaved] = useState(initial?.saved ?? false);
  const [s, setS] = useState<DisplaySettings | null>(initial?.settings ?? null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);

  if (!s) return <><PageHeader title="Экран покупателя" /><p className="text-sm text-muted-foreground">Нет доступных точек.</p></>;
  const cur = s;
  const set = <K extends keyof DisplaySettings>(k: K, v: DisplaySettings[K]) => setS({ ...cur, [k]: v });
  const setLink = (i: number, patch: Partial<QrLink>) => set("qrLinks", cur.qrLinks.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  async function pick(id: string) {
    setOutletId(id); setLoading(true);
    try { const d = await api<DisplaySettingsData>("GET", `/pos/display/settings?outletId=${id}`); setS(d.settings); setSaved(d.saved); } catch (e) { err(e); } finally { setLoading(false); }
  }
  async function save() {
    setBusy(true);
    try {
      const d = await api<DisplaySettingsData>("PATCH", "/pos/display/settings", { outletId, settings: cur });
      setS(d.settings); setSaved(d.saved);
      toast.success("Настройки экрана сохранены. Экран обновится в течение минуты.");
    } catch (e) { err(e); } finally { setBusy(false); }
  }
  function addLink(kind: QrKind) {
    if (cur.qrLinks.length >= 6) return;
    set("qrLinks", [...cur.qrLinks, { id: `l${Date.now().toString(36)}`, kind, label: kind === "social" ? "Мы в соцсетях" : kind === "preorder" ? "Предзаказ тортов" : "Ссылка", caption: "", url: "https://example.com/", corner: false }]);
  }

  return (
    <>
      <PageHeader title="Экран покупателя" description="Что видит покупатель на втором экране кассы: слайды хитов и новинок, подсказки к чеку, QR-коды и оценка покупки." actions={
        <Button className="rounded-xl" onClick={() => void save()} disabled={busy || loading}>{busy ? <Loader2 className="animate-spin" /> : <Save />} Сохранить</Button>
      } />
      <div className="mb-4 grid max-w-sm gap-1.5 text-sm">
        <span className="text-muted-foreground">Точка</span>
        <select className={sel} value={outletId} onChange={(e) => void pick(e.target.value)}>{outlets.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
        {!saved && <span className="text-xs text-muted-foreground">Настройки ещё не сохранялись: действуют значения по умолчанию, ссылки — демо-заглушки.</span>}
      </div>
      <div className={loading ? "pointer-events-none opacity-60" : undefined}>
        <div className="grid gap-4 lg:grid-cols-2">
          <Section title="Слайды без чека" description="Пока чек пустой, экран показывает хиты продаж точки (по чекам за 30 дней) и новинки, затем QR-коды." padded>
            <div className="grid gap-4">
              <Toggle label="Показывать слайды" checked={cur.slideshowEnabled} onChange={(v) => set("slideshowEnabled", v)} hint="Выключено — просто «Добро пожаловать»." />
              <div className="grid gap-3 sm:grid-cols-3">
                <Num label="Секунд на слайд" min={4} max={30} value={cur.slideSeconds} onChange={(v) => set("slideSeconds", v)} />
                <Num label="Товарных слайдов" min={0} max={20} value={cur.maxProducts} onChange={(v) => set("maxProducts", v)} />
                <Num label="«Новинка», дней" min={1} max={90} value={cur.newDays} onChange={(v) => set("newDays", v)} hint="Товар создан не раньше" />
              </div>
              <p className="text-xs text-muted-foreground">Фото берутся из карточки товара. Нет фото — слайд рисуется цветом плитки кассы.</p>
            </div>
          </Section>
          <Section title="Подсказка и оценка" description="Подсказка использует тот же подбор «к чеку», что и помощник продавца." padded>
            <div className="grid gap-4">
              <Toggle label="Подсказка к чеку" checked={cur.upsellEnabled} onChange={(v) => set("upsellEnabled", v)} hint="Пока кассир собирает чек: «К «Капучино» подойдёт: Круассан — 190 ₽»." />
              <Toggle label="Оценка покупки после оплаты" checked={cur.ratingEnabled} onChange={(v) => set("ratingEnabled", v)} hint="Смайлики на экране покупателя. Оценка сохраняется на чек и кассира." />
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="grid gap-1 text-sm"><span className="font-medium">Смайликов</span>
                  <select className={sel} value={cur.ratingScale} onChange={(e) => set("ratingScale", e.target.value === "3" ? 3 : 5)}><option value="5">5 (от ужасно до отлично)</option><option value="3">3 (плохо, нормально, отлично)</option></select>
                </label>
                <Num label="Секунд на оценку" min={8} max={60} value={cur.ratingSeconds} onChange={(v) => set("ratingSeconds", v)} hint="Потом окно исчезает само" />
              </div>
            </div>
          </Section>
        </div>

        <Section className="mt-4" title="QR-коды" description="Предзаказ тортов и соцсети. Ссылки показываются слайдами между товарами; отмеченная «в углу» — маленьким QR на товарных слайдах." padded
          actions={<>
            <Button variant="outline" size="sm" className="rounded-lg" disabled={cur.qrLinks.length >= 6} onClick={() => addLink("preorder")}><Plus /> Предзаказ</Button>
            <Button variant="outline" size="sm" className="rounded-lg" disabled={cur.qrLinks.length >= 6} onClick={() => addLink("social")}><Plus /> Соцсеть</Button>
          </>}>
          {cur.qrLinks.length === 0 && <p className="text-sm text-muted-foreground">Ссылок нет: QR-слайдов не будет.</p>}
          <div className="grid gap-3">
            {cur.qrLinks.map((l, i) => (
              <div key={l.id} className="grid gap-3 rounded-xl border p-3 lg:grid-cols-[9rem_1fr_1.4fr_auto]">
                <label className="grid gap-1 text-xs text-muted-foreground">Тип
                  <select className={sel} value={l.kind} onChange={(e) => setLink(i, { kind: e.target.value as QrKind })}>{QR_KINDS.map((k) => <option key={k} value={k}>{QR_KIND_LABEL[k]}</option>)}</select>
                </label>
                <label className="grid gap-1 text-xs text-muted-foreground">Подпись<Input className="h-10 rounded-lg text-sm text-foreground" value={l.label} maxLength={60} onChange={(e) => setLink(i, { label: e.target.value })} /></label>
                <label className="grid gap-1 text-xs text-muted-foreground">Ссылка (https://…)<Input className="h-10 rounded-lg text-sm text-foreground" inputMode="url" value={l.url} maxLength={500} onChange={(e) => setLink(i, { url: e.target.value })} /></label>
                <div className="flex items-end gap-2"><Button type="button" variant="outline" size="icon" aria-label="Удалить ссылку" onClick={() => set("qrLinks", cur.qrLinks.filter((_, j) => j !== i))}><Trash2 /></Button></div>
                <label className="grid gap-1 text-xs text-muted-foreground lg:col-span-2 lg:col-start-2">Подпись под названием (необязательно)<Input className="h-10 rounded-lg text-sm text-foreground" value={l.caption} maxLength={120} onChange={(e) => setLink(i, { caption: e.target.value })} /></label>
                <div className="flex flex-wrap items-center gap-3 lg:col-span-2">
                  <label className="flex items-center gap-2 text-sm"><Switch checked={l.corner} onCheckedChange={(v) => set("qrLinks", cur.qrLinks.map((x, j) => ({ ...x, corner: j === i ? v : v ? false : x.corner })))} /> QR в углу товарных слайдов</label>
                  {isPlaceholderUrl(l.url) && <Pill tone="warning">Демо-заглушка: ссылка не настоящая, замените её</Pill>}
                </div>
              </div>
            ))}
          </div>
        </Section>
      </div>
    </>
  );
}
