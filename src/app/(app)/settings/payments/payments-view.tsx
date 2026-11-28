"use client";

import { useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, ExternalLink, Loader2, Plug, Save, Trash2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { PageHeader, Pill, Section } from "@/components/kit/page";
import { api, ApiError } from "@/lib/api-client";
import { formatDateTime } from "@/lib/dates";
import { PROVIDER_BY_ID, providersFor, type EffectiveChannel, type PaymentChannel, type ProviderField } from "@/lib/pos/payments";

type Opt = { value: string; label: string };
export interface PaySettings {
  outletId: string; outletName: string; demo: boolean; saved: boolean;
  cardProvider: string; sbpProvider: string; allowManualCard: boolean; cardTimeoutSec: number; sbpTimeoutSec: number;
  providers: Record<string, { config: Record<string, string>; secrets: Record<string, boolean> }>;
  effective: { card: EffectiveChannel; sbp: EffectiveChannel };
  lastTest: { at: string; ok: boolean; message: string | null } | null;
}
interface TestOut { ok: boolean; message: string; notConnected: boolean; emulated: boolean }

const err = (e: unknown) => toast.error(e instanceof ApiError ? e.message : "Ошибка");
const sel = "h-10 w-full rounded-lg border bg-background px-3 text-sm";

/** Состояние способа оплаты на кассе — только то, что есть на самом деле. */
function stateOf(e: EffectiveChannel, channel: PaymentChannel): { tone: "olive" | "warning" | "neutral" | "danger"; label: string } {
  if (e.mode === "provider") return e.emulated ? { tone: "warning", label: "Эмулятор (демо), банк не подключён" } : { tone: "olive", label: `Подключено: ${e.title}` };
  if (e.mode === "manual") return { tone: e.notConnected ? "danger" : "neutral", label: e.notConnected ? "Не подключено — карта вручную" : "Вручную: кассир подтверждает по слипу" };
  return { tone: "danger", label: channel === "SBP" ? "Не подключено" : "Недоступно" };
}

export function PaymentsView({ outlets, initial, demo }: { outlets: Opt[]; initial: PaySettings | null; demo: boolean }) {
  const [outletId, setOutletId] = useState(initial?.outletId ?? "");
  const [data, setData] = useState<PaySettings | null>(initial);
  const [cardProvider, setCardProvider] = useState(initial?.cardProvider ?? "manual");
  const [sbpProvider, setSbpProvider] = useState(initial?.sbpProvider ?? "none");
  const [allowManual, setAllowManual] = useState(initial?.allowManualCard ?? true);
  const [cardTimeout, setCardTimeout] = useState(String(initial?.cardTimeoutSec ?? 90));
  const [sbpTimeout, setSbpTimeout] = useState(String(initial?.sbpTimeoutSec ?? 300));
  const [cfg, setCfg] = useState<Record<string, Record<string, string>>>(initial?.providers ? Object.fromEntries(Object.entries(initial.providers).map(([k, v]) => [k, v.config])) : {});
  const [secrets, setSecrets] = useState<Record<string, Record<string, string | null>>>({});
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState<PaymentChannel | null>(null);
  const [tests, setTests] = useState<Partial<Record<PaymentChannel, TestOut>>>({});
  const [loading, setLoading] = useState(false);

  function apply(d: PaySettings) {
    setData(d); setOutletId(d.outletId);
    setCardProvider(d.cardProvider); setSbpProvider(d.sbpProvider); setAllowManual(d.allowManualCard);
    setCardTimeout(String(d.cardTimeoutSec)); setSbpTimeout(String(d.sbpTimeoutSec));
    setCfg(Object.fromEntries(Object.entries(d.providers).map(([k, v]) => [k, v.config])));
    setSecrets({}); setTests({});
  }
  async function pickOutlet(id: string) {
    setOutletId(id); setLoading(true);
    try { apply(await api<PaySettings>("GET", `/pos/payment-settings?outletId=${id}`)); } catch (e) { err(e); } finally { setLoading(false); }
  }
  async function save() {
    if (!data) return;
    setBusy(true);
    try {
      const used = new Set([cardProvider, sbpProvider]);
      const providers = Object.fromEntries([...used].filter((p) => PROVIDER_BY_ID.get(p)?.fields.length).map((p) => [p, { config: cfg[p] ?? {}, secrets: secrets[p] ?? {} }]));
      const d = await api<PaySettings>("PATCH", "/pos/payment-settings", {
        outletId, cardProvider, sbpProvider, allowManualCard: allowManual,
        cardTimeoutSec: Math.min(300, Math.max(20, Number(cardTimeout) || 90)), sbpTimeoutSec: Math.min(1800, Math.max(60, Number(sbpTimeout) || 300)), providers,
      });
      apply(d);
      toast.success("Настройки сохранены");
    } catch (e) { err(e); } finally { setBusy(false); }
  }
  async function test(channel: PaymentChannel) {
    setTesting(channel);
    try { setTests((t) => ({ ...t, [channel]: undefined })); const r = await api<TestOut>("POST", "/pos/payment-settings/test", { outletId, channel }); setTests((t) => ({ ...t, [channel]: r })); } catch (e) { err(e); } finally { setTesting(null); }
  }

  if (!data) return <><PageHeader title="Платежи: карта и СБП" /><p className="text-sm text-muted-foreground">Нет доступных точек.</p></>;

  const dirty = data.cardProvider !== cardProvider || data.sbpProvider !== sbpProvider;
  const readOnly = demo;
  const card = stateOf(data.effective.card, "CARD");
  const sbp = stateOf(data.effective.sbp, "SBP");

  function renderFields(providerId: string, channel: PaymentChannel) {
    const info = PROVIDER_BY_ID.get(providerId);
    if (!info?.fields.some((f) => !f.channel || f.channel === channel)) return null;
    return (
      <div className="grid gap-3">
        {info.fields.filter((f: ProviderField) => !f.channel || f.channel === channel).map((f: ProviderField) => {
          const isSet = !!data!.providers[providerId]?.secrets[f.key];
          const pending = secrets[providerId]?.[f.key];
          return (
            <label key={f.key} className="grid gap-1 text-sm">
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{f.label}{f.required ? " *" : ""}</span>
                {!f.verified && <Pill tone="warning">название поля не проверено</Pill>}
                {f.secret && isSet && pending === undefined && <Pill tone="olive">задан</Pill>}
                {f.secret && pending === null && <Pill tone="danger">будет удалён</Pill>}
              </span>
              {f.secret ? (
                <span className="flex gap-2">
                  {/PEM/.test(f.label) ? (
                    <Textarea disabled={readOnly} rows={3} className="font-mono text-xs" value={typeof pending === "string" ? pending : ""} placeholder={isSet ? "Задан. Вставьте новое значение, чтобы заменить" : "-----BEGIN…"} onChange={(e) => setSecrets((s) => ({ ...s, [providerId]: { ...s[providerId], [f.key]: e.target.value } }))} />
                  ) : (
                    <Input disabled={readOnly} type="password" autoComplete="new-password" className="h-10 rounded-lg" value={typeof pending === "string" ? pending : ""} placeholder={isSet ? "Задан. Введите новое значение, чтобы заменить" : ""} onChange={(e) => setSecrets((s) => ({ ...s, [providerId]: { ...s[providerId], [f.key]: e.target.value } }))} />
                  )}
                  {isSet && !readOnly && <Button type="button" variant="outline" size="icon" aria-label="Удалить значение" onClick={() => setSecrets((s) => ({ ...s, [providerId]: { ...s[providerId], [f.key]: pending === null ? "" : null } }))}><Trash2 /></Button>}
                </span>
              ) : (
                <Input disabled={readOnly} className="h-10 rounded-lg" type={f.type === "number" ? "number" : "text"} value={cfg[providerId]?.[f.key] ?? ""} placeholder={f.placeholder} onChange={(e) => setCfg((c) => ({ ...c, [providerId]: { ...c[providerId], [f.key]: e.target.value } }))} />
              )}
              {f.hint && <span className="text-xs text-muted-foreground">{f.hint}</span>}
            </label>
          );
        })}
      </div>
    );
  }

  function renderChannel(channel: PaymentChannel) {
    const id = channel === "CARD" ? cardProvider : sbpProvider;
    const info = PROVIDER_BY_ID.get(id);
    const t = tests[channel];
    return (
      <div className="grid gap-4">
        <label className="grid gap-1.5 text-sm">
          <span className="text-muted-foreground">{channel === "CARD" ? "Как принимаем карты" : "Как принимаем СБП"}</span>
          <select disabled={readOnly} className={sel} value={id} onChange={(e) => (channel === "CARD" ? setCardProvider : setSbpProvider)(e.target.value)}>
            {channel === "SBP" && <option value="none">Не подключён</option>}
            {providersFor(channel).map((p) => <option key={p.id} value={p.id}>{p.title}{p.kind === "skeleton" ? " — заготовка" : ""}</option>)}
          </select>
        </label>
        {info && (
          <div className="grid gap-2 rounded-xl bg-muted/50 p-3 text-sm">
            <p>{info.summary}</p>
            <p className="text-muted-foreground"><span className="font-medium text-foreground">Что нужно от банка:</span> {info.needs}</p>
            {info.kind === "skeleton" && <p className="text-warning">Драйвер этого провайдера не написан: связь с банком не работает, на кассе выбор не действует (карта останется ручной, СБП недоступен). Поля можно заполнить заранее.</p>}
            {info.docsUrl && <a href={info.docsUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-olive underline-offset-4 hover:underline">Документация <ExternalLink className="size-3.5" /></a>}
          </div>
        )}
        {renderFields(id, channel)}
        {channel === "CARD" ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex items-center justify-between gap-3 rounded-xl border px-3 py-2 text-sm sm:col-span-2">
              <span>Разрешить подтверждать карту вручную (по слипу), если терминал не отвечает<span className="block text-xs text-muted-foreground">Потребуется PIN руководителя. Платёж попадёт в сверку как ручной.</span></span>
              <Switch disabled={readOnly} checked={allowManual} onCheckedChange={setAllowManual} />
            </label>
            <label className="grid gap-1 text-sm"><span className="text-muted-foreground">Ждать терминал, секунд (20–300)</span><Input disabled={readOnly} type="number" className="h-10 rounded-lg" value={cardTimeout} onChange={(e) => setCardTimeout(e.target.value)} /></label>
          </div>
        ) : (
          <label className="grid gap-1 text-sm sm:max-w-xs"><span className="text-muted-foreground">QR действует, секунд (60–1800)</span><Input disabled={readOnly} type="number" className="h-10 rounded-lg" value={sbpTimeout} onChange={(e) => setSbpTimeout(e.target.value)} /></label>
        )}
        <div className="grid gap-2">
          <div>
            <Button type="button" variant="outline" disabled={testing !== null || dirty || id === "none"} onClick={() => void test(channel)}>
              {testing === channel ? <Loader2 className="animate-spin" /> : <Plug />} Проверить связь
            </Button>
            {dirty && <span className="ml-3 text-xs text-muted-foreground">Сначала сохраните: проверка идёт по сохранённым настройкам</span>}
          </div>
          {t && (
            <p className={`flex items-start gap-2 rounded-lg px-3 py-2 text-sm ${t.ok ? "bg-olive-soft dark:bg-olive/15" : "bg-danger-soft dark:bg-destructive/15"}`}>
              {t.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-olive" /> : <XCircle className="mt-0.5 size-4 shrink-0 text-destructive" />}
              <span>{t.message}</span>
            </p>
          )}
        </div>
      </div>
    );
  }

  return (
    <>
      <PageHeader
        title="Платежи: карта и СБП"
        description="Как касса точки принимает безналичные: сумму отправляет на терминал банка, показывает QR СБП и пробивает чек только после одобрения. Пока банк не выбран, работает ручное подтверждение карты."
        actions={!readOnly ? <Button onClick={() => void save()} disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <Save />} Сохранить</Button> : undefined}
      />
      {readOnly && <p className="mb-4 rounded-xl bg-warning-soft px-4 py-3 text-sm">Это демо-версия: здесь работает только эмулятор банка. Данные настоящего банка вводить и сохранять нельзя.</p>}
      <div className="mb-4 grid gap-3 sm:grid-cols-[minmax(0,18rem)_1fr] sm:items-end">
        <label className="grid gap-1.5 text-sm">
          <span className="text-muted-foreground">Точка</span>
          <select className={sel} value={outletId} onChange={(e) => void pickOutlet(e.target.value)} disabled={loading || outlets.length < 2}>
            {outlets.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        <div className="flex flex-wrap gap-2 text-sm">
          <span className="flex items-center gap-2">Карта на кассе: <Pill tone={card.tone}>{card.label}</Pill></span>
          <span className="flex items-center gap-2">СБП на кассе: <Pill tone={sbp.tone}>{sbp.label}</Pill></span>
        </div>
      </div>
      {data.lastTest && <p className="mb-4 text-xs text-muted-foreground">Последняя проверка связи: {formatDateTime(data.lastTest.at)} — {data.lastTest.ok ? "успешно" : "не пройдена"}. {data.lastTest.message}</p>}
      <div className={loading ? "pointer-events-none opacity-60" : ""}>
        <div className="grid gap-4 lg:grid-cols-2">
          <Section padded title="Банковская карта (терминал)">{renderChannel("CARD")}</Section>
          <Section padded title="СБП (QR-код)">{renderChannel("SBP")}</Section>
        </div>
      </div>
      <p className="mt-4 text-xs text-muted-foreground">Логины, пароли и токены хранятся зашифрованно и в браузер не возвращаются: после сохранения видно только «задан». Сверка платежей с чеками: «Продажи → Платежи».</p>
    </>
  );
}
