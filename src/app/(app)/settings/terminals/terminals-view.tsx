"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { MonitorCheck, MonitorOff, MonitorSmartphone, RefreshCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader, Pill, Section } from "@/components/kit/page";
import { useConfirm } from "@/components/kit/confirm";
import { api, ApiError } from "@/lib/api-client";
import { formatDate } from "@/lib/dates";
import { IDLE_LOCK_OPTIONS } from "@/lib/pos/terminal";

type Opt = { value: string; label: string };
interface Terminal { id: string; name: string; outletId: string; outletName: string; idleLockMin: number; createdAt: string; lastSeenAt: string; createdBy: string | null; current: boolean; kind?: "BROWSER" | "DESKTOP" }
interface IssuedCode { id: string; code: string; name: string; outletName: string; expiresAt: string }
interface Data { current: { id: string; name: string; outletName: string } | null; terminals: Terminal[] }

const idleLabel = (m: number) => (m === 0 ? "Не блокировать" : `через ${m} мин`);
const err = (e: unknown) => toast.error(e instanceof ApiError ? e.message : "Ошибка");

/** «Добавить кассу»: одноразовый код для программы «Хлебно Касса» (10 минут, один раз). */
function PairingSection({ outlets }: { outlets: Opt[] }) {
  const router = useRouter();
  const [outletId, setOutletId] = useState(outlets[0]?.value ?? "");
  const [name, setName] = useState("");
  const [issued, setIssued] = useState<IssuedCode | null>(null);
  const [left, setLeft] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!issued) return;
    const tick = () => setLeft(Math.max(0, Math.floor((new Date(issued.expiresAt).getTime() - Date.now()) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [issued]);

  // Код ушёл в программу: касса появилась в списке — карточку с кодом убираем.
  const watch = useCallback(async () => {
    if (!issued) return;
    try {
      const d = await api<{ pairings: { id: string }[] }>("GET", "/pos/terminals/pairings");
      if (!d.pairings.some((p) => p.id === issued.id) && Date.now() < new Date(issued.expiresAt).getTime()) { setIssued(null); toast.success("Программа привязана к точке"); router.refresh(); }
    } catch { /* повторим */ }
  }, [issued, router]);
  useEffect(() => {
    if (!issued) return;
    const t = setInterval(() => void watch(), 4000);
    return () => clearInterval(t);
  }, [issued, watch]);

  async function create() {
    setBusy(true);
    try { setIssued(await api<IssuedCode>("POST", "/pos/terminals/pairings", { outletId, name: name.trim() || null })); } catch (e) { err(e); } finally { setBusy(false); }
  }
  async function regenerate() {
    if (!issued) return;
    setBusy(true);
    try { setIssued(await api<IssuedCode>("POST", `/pos/terminals/pairings/${issued.id}/regenerate`)); } catch (e) { err(e); } finally { setBusy(false); }
  }
  async function cancel() {
    if (!issued) return;
    try { await api("DELETE", `/pos/terminals/pairings/${issued.id}`); setIssued(null); } catch (e) { err(e); }
  }
  const expired = !!issued && left === 0;
  const pretty = issued ? `${issued.code.slice(0, 3)} ${issued.code.slice(3)}` : "";

  return (
    <Section padded title="Добавить кассу — программа «Хлебно Касса»">
      {issued ? (
        <div className="grid gap-3" data-testid="pairing-code">
          <p className="text-sm text-muted-foreground">{issued.name}. Введите код в программе «Хлебно Касса» на кассовом компьютере. Код действует один раз.</p>
          <div className={`rounded-xl border bg-muted/40 px-4 py-5 text-center ${expired ? "opacity-50" : ""}`}>
            <div className="font-mono text-4xl font-semibold tracking-[0.2em] sm:text-5xl" aria-label="Код привязки">{pretty}</div>
            <div className="mt-2 text-sm text-muted-foreground">{expired ? "Код истёк" : `Осталось ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`}</div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={busy} onClick={() => void regenerate()}><RefreshCw /> Новый код</Button>
            <Button variant="ghost" onClick={() => void cancel()}><X /> Отменить</Button>
          </div>
        </div>
      ) : (
        <div className="grid gap-3">
          <p className="text-sm text-muted-foreground">Получите одноразовый код на 10 минут и введите его в программе. Входить руководителем на кассе не нужно: программа сама станет кассой выбранной точки.</p>
          <label className="grid gap-1.5 text-sm">
            <span className="text-muted-foreground">Точка</span>
            <select className="h-11 rounded-lg border bg-background px-3" value={outletId} onChange={(e) => setOutletId(e.target.value)}>
              {outlets.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
          <label className="grid gap-1.5 text-sm">
            <span className="text-muted-foreground">Название кассы (необязательно)</span>
            <input className="h-11 rounded-lg border bg-background px-3" value={name} maxLength={80} placeholder="Касса у входа" onChange={(e) => setName(e.target.value)} />
          </label>
          <Button className="h-11 justify-self-start" disabled={!outletId || busy} onClick={() => void create()}><MonitorSmartphone /> Добавить кассу</Button>
        </div>
      )}
    </Section>
  );
}

export function TerminalsView({ data, outlets, demo }: { data: Data; outlets: Opt[]; demo: boolean }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [outletId, setOutletId] = useState(outlets[0]?.value ?? "");
  const [idle, setIdle] = useState(5);
  const [busy, setBusy] = useState(false);

  async function makeCurrent() {
    setBusy(true);
    try {
      await api("POST", "/pos/terminals", { outletId, idleLockMin: idle });
      toast.success("Этот браузер теперь касса точки");
      router.refresh();
    } catch (e) { err(e); } finally { setBusy(false); }
  }
  async function openWelcome() {
    await api("POST", "/auth/logout").catch(() => undefined);
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- после выхода — экран входа кассы
    window.location.href = "/terminal";
  }
  async function leaveCurrent() {
    try { await api("DELETE", "/terminal"); toast.success("Режим кассы на этом браузере выключен"); window.location.reload(); } catch (e) { err(e); }
  }
  async function revoke(t: Terminal) {
    if (!(await confirm({ title: `Отключить «${t.name}»?`, description: "Все, кто сейчас работает на этой кассе, выйдут из системы. На том компьютере снова будет обычная страница входа.", confirmLabel: "Отключить", destructive: true }))) return;
    try { await api("DELETE", `/pos/terminals/${t.id}`); toast.success("Касса отключена"); router.refresh(); } catch (e) { err(e); }
  }
  async function setIdleFor(t: Terminal, m: number) {
    try { await api("PATCH", `/pos/terminals/${t.id}`, { idleLockMin: m }); toast.success("Сохранено"); router.refresh(); } catch (e) { err(e); }
  }

  return (
    <>
      <PageHeader
        title="Кассы точек"
        description="Кассовый компьютер точки открывается экраном «Добро пожаловать»: кассир нажимает своё имя и вводит PIN, после закрытия смены система сама выходит из профиля. Обычный вход с других устройств не меняется."
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Section padded title="Этот браузер">
          {data.current ? (
            <div className="grid gap-3">
              <p className="text-sm">Этот браузер — <span className="font-medium">{data.current.name}</span> ({data.current.outletName}).</p>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => void openWelcome()}><MonitorCheck /> Выйти и открыть экран кассы</Button>
                <Button variant="outline" onClick={() => void leaveCurrent()}><MonitorOff /> Выключить режим кассы</Button>
              </div>
            </div>
          ) : (
            <div className="grid gap-3">
              <p className="text-sm text-muted-foreground">Включайте на компьютере, который стоит на кассе. Секрет кассы хранится только в этом браузере; отключить кассу можно здесь в любой момент.</p>
              <label className="grid gap-1.5 text-sm">
                <span className="text-muted-foreground">Точка</span>
                <select className="h-10 rounded-lg border bg-background px-3" value={outletId} onChange={(e) => setOutletId(e.target.value)}>
                  {outlets.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </label>
              <label className="grid gap-1.5 text-sm">
                <span className="text-muted-foreground">Блокировать кассу при простое</span>
                <select className="h-10 rounded-lg border bg-background px-3" value={idle} onChange={(e) => setIdle(Number(e.target.value))}>
                  {IDLE_LOCK_OPTIONS.map((m) => <option key={m} value={m}>{idleLabel(m)}</option>)}
                </select>
              </label>
              <Button className="justify-self-start" disabled={!outletId || busy} onClick={() => void makeCurrent()}><MonitorCheck /> Сделать этот браузер кассой точки</Button>
            </div>
          )}
        </Section>
        <PairingSection outlets={outlets} />
        <Section padded title="Как это работает">
          <ul className="grid list-disc gap-1.5 pl-4 text-sm text-muted-foreground">
            <li>На экране «Добро пожаловать» видны сотрудники точки, у которых задан PIN (меню кассы → «PIN для кассы»).</li>
            <li>Вход по PIN даёт только кассовые права: касса, мессенджер, свои задачи, рабочие разделы продавца. Финансы и настройки — через «Вход для руководителя».</li>
            <li>После 5 неверных PIN подряд PIN сотрудника блокируется на 5 минут.</li>
            <li>При простое касса блокируется, чек сохраняется; продолжить можно тем же PIN.</li>
          </ul>
        </Section>
      </div>
      <Section title="Подключённые кассы" className="mt-4">
        {data.terminals.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">Пока ни один браузер не отмечен как касса.</p>
        ) : (
          <ul className="divide-y">
            {data.terminals.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 font-medium">{t.name}{t.kind === "DESKTOP" && <Pill tone="info">Программа</Pill>}{t.current && <Pill tone="olive">Этот браузер</Pill>}</div>
                  <div className="text-xs text-muted-foreground">{t.outletName} · {t.kind === "DESKTOP" ? "привязал" : "включил"} {t.createdBy ?? "—"} {formatDate(t.createdAt)} · последний раз на связи {formatDate(t.lastSeenAt)}</div>
                </div>
                <select className="h-9 rounded-lg border bg-background px-2 text-sm" value={t.idleLockMin} disabled={demo && !t.current} onChange={(e) => void setIdleFor(t, Number(e.target.value))} aria-label="Блокировка при простое">
                  {IDLE_LOCK_OPTIONS.map((m) => <option key={m} value={m}>{idleLabel(m)}</option>)}
                </select>
                {t.current
                  ? <Button size="sm" variant="outline" onClick={() => void leaveCurrent()}>Выключить</Button>
                  : <Button size="sm" variant="outline" disabled={demo} title={demo ? "В демо можно выключить только свой браузер" : undefined} onClick={() => void revoke(t)}>Отключить</Button>}
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}
