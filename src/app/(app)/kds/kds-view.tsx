"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bell, BellOff, Check, ChefHat, Clock, CookingPot, Maximize, Minimize, MessageSquare, Printer, RefreshCw, RotateCcw, Volume2 } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { DueTimeBadge } from "@/components/orders/due-time-badge";

type Line = { id: string; name: string; qty: number; qtyText: string; unit: string; needsKitchen: boolean };
type KdsOrder = {
  id: string;
  number: number;
  status: "NEW" | "CONFIRMED" | "IN_PRODUCTION" | "READY";
  source: string;
  channel: string;
  fulfillment: "DELIVERY" | "PICKUP";
  createdAt: string;
  dueAt: string | null;
  updatedAt: string;
  comment: string | null;
  customerName: string | null;
  outlet: { id: string; name: string } | null;
  hasKitchenItems: boolean;
  lines: Line[];
};
type KdsResponse = { scope: "kitchen" | "all"; serverTime: string; canChangeStatus: boolean; orders: KdsOrder[] };

type ColumnKey = "new" | "cooking" | "ready";
const COLUMNS: { key: ColumnKey; title: string; statuses: KdsOrder["status"][]; hint: string }[] = [
  { key: "new", title: "Новые / Ждут", statuses: ["NEW", "CONFIRMED"], hint: "Ещё не взяты в работу" },
  { key: "cooking", title: "Готовятся", statuses: ["IN_PRODUCTION"], hint: "В работе на кухне" },
  { key: "ready", title: "Готовы к выдаче", statuses: ["READY"], hint: "За последние 12 часов" },
];

const REFRESH_MS = 5000;
const SOUND_KEY = "ladno.kds.sound";

const mskTime = (iso: string) => new Date(iso).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" });

function fmtElapsed(sec: number) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? h + ":" + pad(m) + ":" + pad(ss) : pad(m) + ":" + pad(ss);
}

/** Двойной «кухонный» звонок через Web Audio API — без внешних аудиофайлов. */
function ring(ctx: AudioContext) {
  const t0 = ctx.currentTime + 0.02;
  const strike = (at: number) => {
    [1318.5, 1760, 2637].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = i === 0 ? "sine" : "triangle";
      osc.frequency.value = freq;
      const peak = i === 0 ? 0.35 : 0.12;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(peak, at + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.55);
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 0.6);
    });
  };
  strike(t0);
  strike(t0 + 0.28);
}

export function KdsView({ canChangeStatus, userName }: { canChangeStatus: boolean; userName: string }) {
  const [scope, setScope] = useState<"kitchen" | "all">("kitchen");
  const [data, setData] = useState<KdsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [soundOn, setSoundOn] = useState(true);
  const [audioReady, setAudioReady] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [mobileTab, setMobileTab] = useState<ColumnKey>("new");
  const [ticket, setTicket] = useState<KdsOrder | null>(null);
  const audioRef = useRef<AudioContext | null>(null);
  const seenRef = useRef<Set<string> | null>(null);

  // Часы для живых таймеров.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      try {
        if (localStorage.getItem(SOUND_KEY) === "0") setSoundOn(false);
      } catch { /* ignore */ }
    }, 0);
    return () => clearTimeout(t);
  }, []);

  const ensureAudio = useCallback(async () => {
    try {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      if (!audioRef.current) audioRef.current = new Ctor();
      if (audioRef.current.state !== "running") await audioRef.current.resume();
      const ok = audioRef.current.state === "running";
      setAudioReady(ok);
      return ok ? audioRef.current : null;
    } catch {
      return null;
    }
  }, []);

  // Autoplay-политика: разблокируем звук при первом касании/клике/клавише.
  useEffect(() => {
    const unlock = () => { void ensureAudio(); };
    window.addEventListener("pointerdown", unlock, { once: false });
    window.addEventListener("keydown", unlock, { once: false });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [ensureAudio]);

  const playSound = useCallback(async () => {
    const ctx = await ensureAudio();
    if (ctx) ring(ctx);
    return !!ctx;
  }, [ensureAudio]);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await api<KdsResponse>("GET", "/kds?scope=" + scope);
      setData(res);
      setError(null);
      setLastUpdated(new Date());
      const waiting = res.orders.filter((o) => o.status === "NEW" || o.status === "CONFIRMED").map((o) => o.id);
      if (seenRef.current === null) {
        seenRef.current = new Set(res.orders.map((o) => o.id));
      } else {
        const fresh = waiting.filter((id) => !seenRef.current!.has(id));
        res.orders.forEach((o) => seenRef.current!.add(o.id));
        if (fresh.length) {
          if (soundOn) void playSound();
          toast.info(fresh.length === 1 ? "Новый заказ на кухне" : "Новых заказов на кухне: " + fresh.length, { position: "top-center" });
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось загрузить заказы");
    } finally {
      setLoading(false);
    }
  }, [playSound, scope, soundOn]);

  useEffect(() => {
    seenRef.current = null;
    const first = setTimeout(() => void load(), 0);
    const t = setInterval(() => { if (document.visibilityState === "visible") void load(true); }, REFRESH_MS);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [scope, load]);

  useEffect(() => {
    const onFs = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      toast.error("Браузер не разрешил полноэкранный режим");
    }
  };

  const toggleSound = async () => {
    const next = !soundOn;
    setSoundOn(next);
    try { localStorage.setItem(SOUND_KEY, next ? "1" : "0"); } catch { /* ignore */ }
    if (next) await playSound();
  };

  const changeStatus = async (o: KdsOrder, status: "IN_PRODUCTION" | "READY") => {
    setBusyId(o.id);
    try {
      await api("PATCH", "/kds/" + o.id + "/status", { status });
      toast.success("Заказ №" + o.number + ": " + (status === "READY" ? "готов" : "готовится"), { position: "top-center" });
      await load(true);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Не удалось сменить статус");
      await load(true);
    } finally {
      setBusyId(null);
    }
  };

  const printTicket = (o: KdsOrder) => {
    setTicket(o);
    setTimeout(() => window.print(), 150);
  };

  const grouped = useMemo(() => {
    const g: Record<ColumnKey, KdsOrder[]> = { new: [], cooking: [], ready: [] };
    for (const o of data?.orders ?? []) {
      if (o.status === "NEW" || o.status === "CONFIRMED") g.new.push(o);
      else if (o.status === "IN_PRODUCTION") g.cooking.push(o);
      else if (o.status === "READY") g.ready.push(o);
    }
    g.ready.sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt));
    return g;
  }, [data]);

  const allowChange = canChangeStatus && (data?.canChangeStatus ?? true);

  const renderCard = (o: KdsOrder) => {
    const waiting = o.status !== "READY";
    const elapsed = (now - +new Date(o.createdAt)) / 1000;
    const mins = elapsed / 60;
    const tone = !waiting ? "done" : mins >= 20 ? "late" : mins >= 10 ? "warn" : "ok";
    const kitchen = o.lines.filter((l) => l.needsKitchen);
    const shelf = o.lines.filter((l) => !l.needsKitchen);
    const busy = busyId === o.id;
    return (
      <article
        key={o.id}
        data-testid="kds-card"
        data-order-number={o.number}
        data-status={o.status}
        className={cn(
          "flex flex-col overflow-hidden rounded-2xl border bg-card shadow-sm",
          tone === "late" && "border-red-400/70",
          tone === "warn" && "border-amber-400/70",
        )}
      >
        <header
          className={cn(
            "flex items-center justify-between gap-2 px-3 py-2",
            tone === "ok" && "bg-olive-soft text-foreground",
            tone === "warn" && "bg-amber-100 text-amber-950",
            tone === "late" && "bg-red-100 text-red-950",
            tone === "done" && "bg-muted text-foreground",
          )}
        >
          <div className="min-w-0">
            <div className="num text-2xl font-bold leading-tight">№{o.number}</div>
            <div className="truncate text-xs opacity-80">{o.channel} · {o.customerName ?? "Без имени"}</div>
          </div>
          <div className="flex flex-col items-end">
            <div className="num flex items-center gap-1 text-xl font-semibold tabular-nums" data-testid="kds-timer" title="Время с момента заказа">
              <Clock className="size-4" /> {fmtElapsed(elapsed)}
            </div>
            <div className="text-xs opacity-80">принят {mskTime(o.createdAt)}</div>
          </div>
        </header>
        <div className="flex flex-wrap items-center gap-1.5 px-3 pt-2 text-xs">
          <span className={cn("rounded-full px-2 py-0.5 font-semibold", o.fulfillment === "DELIVERY" ? "bg-sky-100 text-sky-900" : "bg-stone-200 text-stone-900")}>
            {o.fulfillment === "DELIVERY" ? "Доставка" : "Самовывоз"}
          </span>
          {o.status === "CONFIRMED" && <span className="rounded-full bg-muted px-2 py-0.5">Подтверждён</span>}
          {o.dueAt && <DueTimeBadge dueAt={o.dueAt} status={o.status} isDelivery={o.fulfillment === "DELIVERY"} needsKitchen={o.hasKitchenItems} variant="compact" />}
          {o.outlet && <span className="truncate text-muted-foreground">{o.outlet.name}</span>}
        </div>
        <ul className="space-y-1.5 px-3 py-2">
          {(kitchen.length ? kitchen : o.lines).map((l) => (
            <li key={l.id} className="flex items-baseline gap-2 text-lg leading-snug">
              <span className="num min-w-[3.2rem] shrink-0 rounded-md bg-primary px-1.5 text-center font-bold text-primary-foreground">{l.qtyText} {l.unit}</span>
              <span className="font-semibold">{l.name}</span>
            </li>
          ))}
          {kitchen.length > 0 && shelf.length > 0 && (
            <li className="pt-1">
              <div className="text-[11px] uppercase tracking-wide text-muted-foreground">С полки / сборка</div>
              <ul className="mt-0.5 space-y-0.5">
                {shelf.map((l) => (
                  <li key={l.id} className="flex items-baseline gap-2 text-sm text-muted-foreground">
                    <span className="num min-w-[3.2rem] shrink-0 text-center">{l.qtyText} {l.unit}</span>
                    <span>{l.name}</span>
                  </li>
                ))}
              </ul>
            </li>
          )}
        </ul>
        {o.comment && (
          <div className="mx-3 mb-2 flex gap-1.5 rounded-lg bg-amber-50 px-2 py-1.5 text-sm text-amber-950">
            <MessageSquare className="mt-0.5 size-4 shrink-0" />
            <span className="break-words">{o.comment}</span>
          </div>
        )}
        <footer className="mt-auto flex items-stretch gap-2 border-t p-2">
          {allowChange && (o.status === "NEW" || o.status === "CONFIRMED") && (
            <Button className="h-12 flex-1 text-base font-semibold" disabled={busy} onClick={() => changeStatus(o, "IN_PRODUCTION")} data-testid="kds-start">
              <CookingPot /> Взять в работу
            </Button>
          )}
          {allowChange && o.status === "IN_PRODUCTION" && (
            <Button className="h-12 flex-1 bg-olive text-base font-semibold text-olive-foreground hover:bg-olive/90" disabled={busy} onClick={() => changeStatus(o, "READY")} data-testid="kds-done">
              <Check /> Готово
            </Button>
          )}
          {allowChange && o.status === "READY" && (
            <Button variant="outline" className="h-12 flex-1 text-sm" disabled={busy} onClick={() => changeStatus(o, "IN_PRODUCTION")} data-testid="kds-back">
              <RotateCcw /> Вернуть в работу
            </Button>
          )}
          <Button variant="outline" className="h-12 px-3" onClick={() => printTicket(o)} aria-label={"Бегунок заказа №" + o.number} title="Печать бегунка" data-testid="kds-print">
            <Printer /> <span className="hidden xl:inline">Бегунок</span>
          </Button>
        </footer>
      </article>
    );
  };

  const renderColumn = (c: (typeof COLUMNS)[number], mobile = false) => (
    <section key={c.key} className={cn("flex min-w-0 flex-col rounded-2xl bg-muted/40 p-2", mobile && "bg-transparent p-0")} data-testid={"kds-col-" + c.key}>
      {!mobile && (
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-2 px-1">
          <h2 className="text-lg font-semibold">{c.title} <span className="num ml-1 rounded-full bg-background px-2 text-sm">{grouped[c.key].length}</span></h2>
          <span className="text-xs text-muted-foreground">{c.hint}</span>
        </div>
      )}
      {grouped[c.key].length === 0 ? (
        <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">Заказов нет</div>
      ) : (
        <div className={cn("grid gap-3", mobile ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1")}>{grouped[c.key].map(renderCard)}</div>
      )}
    </section>
  );

  return (
    <div className={cn("kds-root", fullscreen && "fixed inset-0 z-50 overflow-y-auto bg-background p-3")} data-testid="kds-root">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="mr-auto flex items-center gap-2">
          <ChefHat className="size-6 text-olive" />
          <div>
            <h1 className="text-xl font-semibold leading-tight">Кухня (KDS)</h1>
            <p className="text-xs text-muted-foreground" data-testid="kds-updated">
              {lastUpdated ? "Обновлено в " + lastUpdated.toLocaleTimeString("ru-RU", { timeZone: "Europe/Moscow" }) + " · автообновление каждые 5 с" : "Загрузка…"}
              {" · "}{userName}
            </p>
          </div>
        </div>
        <div className="inline-flex rounded-lg border bg-card p-0.5" role="group" aria-label="Какие заказы показывать">
          <button type="button" onClick={() => setScope("kitchen")} aria-pressed={scope === "kitchen"} className={cn("h-9 rounded-md px-3 text-sm font-medium", scope === "kitchen" ? "bg-primary text-primary-foreground" : "text-muted-foreground")} data-testid="kds-scope-kitchen">Только кухня</button>
          <button type="button" onClick={() => setScope("all")} aria-pressed={scope === "all"} className={cn("h-9 rounded-md px-3 text-sm font-medium", scope === "all" ? "bg-primary text-primary-foreground" : "text-muted-foreground")} data-testid="kds-scope-all">Все заказы</button>
        </div>
        <Button variant="outline" className="h-9" onClick={() => void load()} disabled={loading} data-testid="kds-refresh"><RefreshCw className={cn(loading && "animate-spin")} /> Обновить</Button>
        <Button variant="outline" className="h-9" onClick={() => void toggleSound()} aria-pressed={soundOn} data-testid="kds-sound">
          {soundOn ? <Bell /> : <BellOff />} Звук: {soundOn ? "Вкл" : "Выкл"}
        </Button>
        <Button variant="outline" className="h-9" onClick={async () => { const ok = await playSound(); if (!ok) toast.error("Браузер пока не разрешил звук — коснитесь экрана и повторите"); }} data-testid="kds-sound-test"><Volume2 /> Тест звука</Button>
        <Button variant="outline" className="h-9" onClick={() => void toggleFullscreen()} data-testid="kds-fullscreen">
          {fullscreen ? <Minimize /> : <Maximize />} {fullscreen ? "Выйти" : "На весь экран"}
        </Button>
      </div>
      {soundOn && !audioReady && (
        <div className="mb-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950">Звук включится после первого касания экрана (так требуют браузеры) или нажмите «Тест звука».</div>
      )}
      {error && <div className="mb-3 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900">{error}</div>}

      {/* Планшет и десктоп: три колонки */}
      <div className="hidden gap-3 md:grid md:grid-cols-3">{COLUMNS.map((c) => renderColumn(c))}</div>

      {/* Телефон: вкладки статусов */}
      <div className="md:hidden">
        <div className="mb-3 grid grid-cols-3 gap-1 rounded-lg border bg-card p-0.5" role="tablist">
          {COLUMNS.map((c) => (
            <button key={c.key} type="button" role="tab" aria-selected={mobileTab === c.key} onClick={() => setMobileTab(c.key)} className={cn("min-h-10 rounded-md px-1 text-xs font-medium leading-tight", mobileTab === c.key ? "bg-primary text-primary-foreground" : "text-muted-foreground")}>
              {c.title} <span className="num">({grouped[c.key].length})</span>
            </button>
          ))}
        </div>
        {renderColumn(COLUMNS.find((c) => c.key === mobileTab)!, true)}
      </div>

      {/* Кухонный бегунок 80 мм — виден только при печати */}
      <div id="kds-ticket" aria-hidden={!ticket}>
        {ticket && (
          <div className="kds-ticket-body">
            <div style={{ textAlign: "center", fontWeight: 700, fontSize: "14pt" }}>ладно. · Кухня</div>
            <div style={{ textAlign: "center", fontWeight: 800, fontSize: "26pt", lineHeight: 1.1 }}>Заказ №{ticket.number}</div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: "11pt", borderBottom: "1px dashed #000", paddingBottom: 4, marginBottom: 4 }}>
              <span>{mskTime(ticket.createdAt)}</span>
              <span style={{ fontWeight: 700 }}>{ticket.fulfillment === "DELIVERY" ? "ДОСТАВКА" : "САМОВЫВОЗ"}</span>
            </div>
            {ticket.dueAt && <div style={{ fontSize: "11pt" }}>Готовность к {mskTime(ticket.dueAt)}</div>}
            {ticket.customerName && <div style={{ fontSize: "11pt" }}>Клиент: {ticket.customerName}</div>}
            <ul style={{ listStyle: "none", padding: 0, margin: "6px 0" }}>
              {ticket.lines.map((l) => (
                <li key={l.id} style={{ display: "flex", gap: 6, fontSize: l.needsKitchen || !ticket.hasKitchenItems ? "15pt" : "11pt", fontWeight: l.needsKitchen || !ticket.hasKitchenItems ? 700 : 400, padding: "2px 0", borderBottom: "1px dotted #999" }}>
                  <span style={{ minWidth: "16mm" }}>{l.qtyText} {l.unit}</span>
                  <span>{l.name}{!l.needsKitchen && ticket.hasKitchenItems ? " (с полки)" : ""}</span>
                </li>
              ))}
            </ul>
            {ticket.comment && <div style={{ fontSize: "12pt", border: "1px solid #000", padding: 4, marginTop: 4 }}><b>Комментарий:</b> {ticket.comment}</div>}
          </div>
        )}
      </div>
      <style>{TICKET_CSS}</style>
    </div>
  );
}

const TICKET_CSS = [
  "#kds-ticket { display: none; }",
  "@media print {",
  "  @page { size: 80mm auto; margin: 3mm; }",
  "  body * { visibility: hidden !important; print-color-adjust: exact; }",
  "  body *:not(:has(#kds-ticket)):not(#kds-ticket):not(#kds-ticket *) { display: none !important; }",
  "  #kds-ticket, #kds-ticket * { visibility: visible !important; }",
  "  #kds-ticket { display: block !important; position: absolute; left: 0; top: 0; width: 74mm; color: #000; background: #fff; font-family: Arial, Helvetica, sans-serif; }",
  "  [data-sonner-toaster] { display: none !important; }",
  "}",
].join("\n");
