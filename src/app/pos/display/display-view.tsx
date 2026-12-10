"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { CheckCircle2, CreditCard, Maximize, Sparkles, XCircle } from "lucide-react";
import { formatRub } from "@/lib/money";
import { parseDisplayMsg, type DisplayMsg, type DisplayPay } from "@/lib/pos/display";
import { fmtCountdown, secondsLeft } from "@/lib/pos/payments";
import type { DisplayContent } from "@/lib/pos/display-content";
import { IdleSlides, type DisplayAuth } from "./idle-slides";
import { RatingPrompt } from "./rating-prompt";
import { OUTLET_KEY, displayChannel, getTerminalKey, readCachedDisplay } from "../lib";

const POLL_MS = 1500;
const CONTENT_MS = 5 * 60_000;
/** Оценку предлагаем только на свежую продажу: экран, открытый позже, старый «Спасибо» не оценивает. */
const FRESH_PAID_MS = 60_000;

async function fetchState(opts: { token?: string | null; outletId?: string | null; terminalKey?: string | null }, signal?: AbortSignal): Promise<{ state: DisplayMsg; updatedAt?: string } | null> {
  let url: string;
  if (opts.token) url = `/api/v1/pos/display/view?token=${encodeURIComponent(opts.token)}`;
  else {
    const q = new URLSearchParams();
    if (opts.outletId) q.set("outletId", opts.outletId);
    if (opts.terminalKey) q.set("terminalKey", opts.terminalKey);
    url = `/api/v1/pos/display${q.toString() ? `?${q}` : ""}`;
  }
  const res = await fetch(url, { credentials: "same-origin", cache: "no-store", signal });
  if (!res.ok) return null;
  const data = await res.json() as { state?: unknown };
  const state = parseDisplayMsg(data.state);
  return state ? { state, updatedAt: (data as { updatedAt?: string }).updatedAt } : null;
}

/**
 * Экран покупателя: первый рендер всегда «Добро пожаловать».
 * Кэш localStorage нельзя читать в useState: на сервере его нет, в браузере он другой —
 * из-за этого React 19 даёт hydration mismatch (#418, HTML). Кэш применяется в эффекте, после гидратации.
 */
export function DisplayView({ token }: { token?: string | null }) {
  const [msg, setMsg] = useState<DisplayMsg>({ type: "idle", outlet: null });
  const [qr, setQr] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [content, setContent] = useState<DisplayContent | null>(null);
  const [auth, setAuth] = useState<DisplayAuth>({ token: token ?? null });
  const [paidFresh, setPaidFresh] = useState(false);
  /** Оплаченный чек, пока покупатель может поставить оценку: держится на экране, даже если кассир уже нажал «Новый чек». */
  const [held, setHeld] = useState<Extract<DisplayMsg, { type: "paid" }> | null>(null);
  const contentRef = useRef<DisplayContent | null>(null);
  const heldRef = useRef(false);
  useEffect(() => { heldRef.current = !!held; }, [held]);
  const lastAt = useRef<string>("");

  const apply = useCallback((next: DisplayMsg) => {
    setMsg(next);
    if (next.type === "paid") setHeld(next.receiptId && contentRef.current?.settings.ratingEnabled ? next : null);
    else if (next.type !== "idle") setHeld(null);
    setError(null);
    const code = next.type === "paid" ? next.qr : next.type === "paying" && next.pay?.state === "waiting" ? next.pay.qr : null;
    if (code) void QRCode.toDataURL(code, { margin: 1, width: 480 }).then(setQr);
    else if (!(next.type === "idle" && heldRef.current)) setQr(null);
  }, []);

  /**
   * Опрос, который ещё в полёте. При уходе со страницы его отменяем сами: иначе WebKit (Safari, iPhone) сам обрывает
   * незавершённый fetch при выгрузке и пишет pageerror «Fetch API cannot load … due to access control checks».
   */
  const inflight = useRef<AbortController | null>(null);
  /** Страница уходит (beforeunload/pagehide): новых опросов не начинаем, пока переход не завершился. */
  const leavingUntil = useRef(0);

  const pull = useCallback(async () => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    if (Date.now() < leavingUntil.current) return;
    if (inflight.current) return; // предыдущий опрос ещё идёт — не наслаиваем запросы
    const ctl = new AbortController();
    inflight.current = ctl;
    const outletId = token ? null : (typeof window !== "undefined" ? window.localStorage.getItem(OUTLET_KEY) : null);
    const terminalKey = token ? null : (typeof window !== "undefined" ? getTerminalKey() : null);
    try {
      // Сначала этот терминал (тот же браузер), если сессии ещё нет — последнее состояние точки (другой телефон того же сотрудника).
      const got = await fetchState({ token, outletId, terminalKey }, ctl.signal)
        ?? (!token && !ctl.signal.aborted ? await fetchState({ outletId: outletId || undefined }, ctl.signal) : null);
      if (ctl.signal.aborted) return;
      if (!got) {
        if (token) setError("Ссылка истекла или неверна. Откройте новый код в меню кассы.");
        return;
      }
      if (got.updatedAt && got.updatedAt === lastAt.current) return;
      if (got.updatedAt) lastAt.current = got.updatedAt;
      setPaidFresh(!got.updatedAt || Date.now() - Date.parse(got.updatedAt) < FRESH_PAID_MS);
      apply(got.state);
    } catch { /* сеть или отмена: оставляем то, что уже на экране */ }
    finally { if (inflight.current === ctl) inflight.current = null; }
  }, [token, apply]);

  useEffect(() => {
    let cachedTimer = 0;
    if (!token) {
      const cached = readCachedDisplay();
      if (cached) cachedTimer = window.setTimeout(() => apply(cached), 0);
    }
    const first = window.setTimeout(() => void pull(), 0);
    const poll = window.setInterval(() => void pull(), POLL_MS);
    const ch = displayChannel();
    if (ch) ch.onmessage = (e: MessageEvent<DisplayMsg>) => { if (parseDisplayMsg(e.data)) { setPaidFresh(true); apply(e.data); } };
    const onShow = () => { leavingUntil.current = 0; void pull(); };
    const stop = () => { inflight.current?.abort(); inflight.current = null; };
    // Если переход отменили (страница осталась), через 5 с опрос возобновится сам.
    const leave = () => { leavingUntil.current = Date.now() + 5000; stop(); };
    const onVisibility = () => { if (document.visibilityState === "hidden") stop(); else void pull(); };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pageshow", onShow);
    window.addEventListener("pagehide", leave);
    window.addEventListener("beforeunload", leave);
    window.addEventListener("focus", onShow);
    return () => {
      window.clearTimeout(cachedTimer);
      window.clearTimeout(first);
      window.clearInterval(poll);
      stop();
      ch?.close();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pageshow", onShow);
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("beforeunload", leave);
      window.removeEventListener("focus", onShow);
    };
  }, [pull, apply, token]);

  // Контент (слайды, QR, настройки подсказок и оценки): по ссылке или по ключу терминала этого браузера, обновляется раз в 5 минут.
  useEffect(() => {
    const a: DisplayAuth = token ? { token } : { terminalKey: getTerminalKey() };
    const t0 = window.setTimeout(() => setAuth(a), 0);
    let ctl: AbortController | null = null;
    let leavingUntil = 0;
    const stop = () => { ctl?.abort(); ctl = null; leavingUntil = Date.now() + 5000; };
    window.addEventListener("pagehide", stop);
    window.addEventListener("beforeunload", stop);
    const load = async () => {
      if (Date.now() < leavingUntil) return;
      ctl?.abort();
      ctl = new AbortController();
      try {
        const res = await fetch(`/api/v1/pos/display/content?${a.token ? `token=${encodeURIComponent(a.token)}` : `terminalKey=${encodeURIComponent(a.terminalKey ?? "")}`}`, { cache: "no-store", signal: ctl.signal });
        if (res.ok) { const c = await res.json() as DisplayContent; contentRef.current = c; setContent(c); }
      } catch { /* без контента экран работает как раньше */ }
    };
    const first = window.setTimeout(() => void load(), 0);
    const iv = window.setInterval(() => void load(), CONTENT_MS);
    return () => {
      window.clearTimeout(t0); window.clearTimeout(first); window.clearInterval(iv);
      stop();
      window.removeEventListener("pagehide", stop);
      window.removeEventListener("beforeunload", stop);
    };
  }, [token]);

  const shown: DisplayMsg = msg.type === "idle" && held && paidFresh ? held : msg;
  const showSlides = !!content && content.settings.slideshowEnabled && content.slides.length > 0;
  const hint = shown.type === "cart" && content?.settings.upsellEnabled !== false ? shown.hint : null;

  return (
    <div className="relative flex h-dvh flex-col bg-background text-foreground">
      <button type="button" className="absolute top-3 right-3 rounded-lg p-2 text-muted-foreground opacity-40 hover:opacity-100" onClick={() => document.documentElement.requestFullscreen?.()} aria-label="Во весь экран"><Maximize className="size-5" /></button>
      {error && shown.type === "idle" && <div className="absolute bottom-6 inset-x-6 text-center text-sm text-muted-foreground">{error}</div>}
      {shown.type === "idle" && showSlides && <IdleSlides content={content} auth={auth} outlet={shown.outlet ?? content.outlet} />}
      {shown.type === "idle" && !showSlides && (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
          <div className="text-5xl font-semibold tracking-tight sm:text-7xl">ХЛЕБНО</div>
          <div className="text-lg text-muted-foreground sm:text-2xl">Добро пожаловать{shown.outlet ? ` · ${shown.outlet}` : ""}</div>
        </div>
      )}
      {shown.type === "paying" && shown.pay && <PayScreen pay={shown.pay} totalKop={shown.totalKop} qr={qr} />}
      {(shown.type === "cart" || (shown.type === "paying" && !shown.pay)) && (
        <div className="flex min-h-0 flex-1 flex-col p-6 sm:p-10">
          <div className="mb-4 text-sm font-medium text-muted-foreground sm:text-base">{shown.type === "paying" ? "Идёт оплата" : "Ваш заказ"}</div>
          <div className="min-h-0 flex-1 overflow-hidden">
            {shown.lines.slice(-10).map((l, i) => (
              <div key={i} className="flex items-baseline justify-between gap-6 border-b py-3 text-xl sm:text-3xl">
                <span className="min-w-0 truncate">{l.name} <span className="text-base text-muted-foreground sm:text-xl">× {l.qty}</span></span>
                <span className="num shrink-0 font-medium">{formatRub(l.amountKop)}</span>
              </div>
            ))}
          </div>
          {hint && (
            <div key={`${hint.name}`} className="mt-3 flex items-center gap-4 rounded-2xl border border-olive/30 bg-olive-soft px-5 py-3 animate-in fade-in slide-in-from-bottom-2 duration-500 dark:bg-olive/15" data-testid="upsell-hint">
              <Sparkles className="size-7 shrink-0 text-olive sm:size-9" />
              <div className="min-w-0">
                <div className="text-sm text-muted-foreground sm:text-lg">{hint.eyebrow}</div>
                <div className="truncate text-xl font-semibold sm:text-3xl">{hint.name} <span className="num text-olive">— {formatRub(hint.priceKop)}</span></div>
              </div>
            </div>
          )}
          {"discountKop" in shown && shown.discountKop > 0 && <div className="flex justify-between pt-4 text-xl text-olive sm:text-2xl"><span>Скидка</span><span className="num">−{formatRub(shown.discountKop)}</span></div>}
          <div className="flex items-end justify-between pt-4">
            <span className="text-2xl text-muted-foreground sm:text-3xl">{shown.type === "paying" ? "К оплате" : "К оплате"}</span>
            <span className="num text-6xl font-semibold tracking-tight sm:text-8xl">{formatRub(shown.totalKop)}</span>
          </div>
        </div>
      )}
      {shown.type === "paid" && (
        <PaidScreen msg={shown} qr={qr} content={content} auth={auth} rate={paidFresh} onRatingDone={() => setHeld(null)} />
      )}
    </div>
  );
}

/** Электронная оплата: СБП — крупный QR на сумму, карта — подсказка у терминала, затем итог. */
function PayScreen({ pay, totalKop, qr }: { pay: DisplayPay; totalKop: number; qr: string | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (pay.state !== "waiting" || !pay.expiresAt) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [pay.state, pay.expiresAt]);
  const left = pay.state === "waiting" ? secondsLeft(pay.expiresAt, now) : null;
  const sbp = pay.channel === "SBP";
  if (pay.state === "approved") {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
        <CheckCircle2 className="size-24 text-olive sm:size-32" />
        <div className="text-5xl font-semibold sm:text-7xl">Оплачено</div>
        <div className="num text-3xl text-muted-foreground sm:text-5xl">{formatRub(pay.amountKop)}</div>
      </div>
    );
  }
  if (pay.state !== "waiting") {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
        <XCircle className="size-24 text-destructive sm:size-32" />
        <div className="text-4xl font-semibold sm:text-6xl">{pay.state === "timeout" ? "Время вышло" : pay.state === "cancelled" ? "Оплата отменена" : "Оплата не прошла"}</div>
        <div className="text-xl text-muted-foreground sm:text-3xl">Обратитесь к кассиру</div>
      </div>
    );
  }
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-5 p-6 text-center">
      <div className="text-xl font-medium text-muted-foreground sm:text-3xl">К оплате</div>
      <div className="num text-6xl font-semibold tracking-tight sm:text-8xl">{formatRub(pay.amountKop || totalKop)}</div>
      {sbp ? (
        <div className="grid justify-items-center gap-3">
          {qr ? (
            // eslint-disable-next-line @next/next/no-img-element -- QR-код из data URL
            <img src={qr} alt="QR-код для оплаты по СБП" className="size-64 rounded-2xl bg-white p-3 sm:size-96" />
          ) : <div className="size-64 animate-pulse rounded-2xl bg-muted sm:size-96" />}
          <div className="text-xl sm:text-3xl">Оплата по СБП: отсканируйте QR в приложении банка</div>
          {left != null && <div className="num text-lg text-muted-foreground sm:text-2xl">QR действует ещё {fmtCountdown(left)}</div>}
        </div>
      ) : (
        <div className="grid justify-items-center gap-3">
          <CreditCard className="size-24 text-muted-foreground sm:size-32" />
          <div className="text-xl sm:text-3xl">Приложите, вставьте карту или телефон к терминалу</div>
          {left != null && <div className="num text-lg text-muted-foreground sm:text-2xl">Ожидаем оплату · {fmtCountdown(left)}</div>}
        </div>
      )}
      {pay.emulated && <div className="rounded-full bg-warning-soft px-4 py-1 text-sm font-medium text-foreground sm:text-base">Демо: эмулятор, QR не настоящий</div>}
    </div>
  );
}

/** После оплаты: спасибо, сдача, QR чека и (если включено) оценка покупки смайликами. Оценка пропадает сама, остальное остаётся до следующего чека. */
function PaidScreen({ msg, qr, content, auth, rate, onRatingDone }: { onRatingDone: () => void; msg: Extract<DisplayMsg, { type: "paid" }>; qr: string | null; content: DisplayContent | null; auth: DisplayAuth; rate: boolean }) {
  const [ended, setEnded] = useState<string | null>(null);
  const rating = rate && !!msg.receiptId && ended !== msg.receiptId && !!content?.settings.ratingEnabled;
  return (
    <div className="flex flex-1 items-center justify-center gap-[5vmin] p-6 text-center portrait:flex-col landscape:flex-row">
      <div className="flex flex-col items-center justify-center gap-6">
        <div className="text-5xl font-semibold sm:text-7xl">Спасибо!</div>
        {msg.changeKop > 0 && <div className="text-2xl sm:text-4xl">Ваша сдача <span className="num font-semibold text-olive">{formatRub(msg.changeKop)}</span></div>}
        {qr && (
          <div className="grid justify-items-center gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element -- QR-код из data URL */}
            <img src={qr} alt="QR-код чека" className={rating ? "size-36 rounded-xl bg-white p-2 sm:size-48" : "size-56 rounded-xl bg-white p-2 sm:size-72"} />
            <div className="max-w-[28ch] text-sm text-muted-foreground sm:text-base">Отсканируйте, чтобы проверить чек в приложении ФНС{msg.emulated ? " (демо: чек не фискальный)" : ""}</div>
          </div>
        )}
      </div>
      {rating && content && msg.receiptId && (
        <RatingPrompt key={msg.receiptId} receiptId={msg.receiptId} scale={content.settings.ratingScale === 3 ? 3 : 5} seconds={content.settings.ratingSeconds} auth={auth} onDone={() => { setEnded(msg.receiptId ?? null); onRatingDone(); }} />
      )}
    </div>
  );
}
