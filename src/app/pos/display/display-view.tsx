"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { CheckCircle2, CreditCard, Maximize, XCircle } from "lucide-react";
import { formatRub } from "@/lib/money";
import { parseDisplayMsg, type DisplayMsg, type DisplayPay } from "@/lib/pos/display";
import { fmtCountdown, secondsLeft } from "@/lib/pos/payments";
import { OUTLET_KEY, displayChannel, getTerminalKey, readCachedDisplay } from "../lib";

const POLL_MS = 1500;

async function fetchState(opts: { token?: string | null; outletId?: string | null; terminalKey?: string | null }): Promise<{ state: DisplayMsg; updatedAt?: string } | null> {
  let url: string;
  if (opts.token) url = `/api/v1/pos/display/view?token=${encodeURIComponent(opts.token)}`;
  else {
    const q = new URLSearchParams();
    if (opts.outletId) q.set("outletId", opts.outletId);
    if (opts.terminalKey) q.set("terminalKey", opts.terminalKey);
    url = `/api/v1/pos/display${q.toString() ? `?${q}` : ""}`;
  }
  const res = await fetch(url, { credentials: "same-origin", cache: "no-store" });
  if (!res.ok) return null;
  const data = await res.json() as { state?: unknown };
  const state = parseDisplayMsg(data.state);
  return state ? { state, updatedAt: (data as { updatedAt?: string }).updatedAt } : null;
}

/** Экран покупателя: сразу читает последнее состояние (сервер + кэш), дальше опрос и BroadcastChannel. */
export function DisplayView({ token }: { token?: string | null }) {
  const [msg, setMsg] = useState<DisplayMsg>(() => {
    if (token || typeof window === "undefined") return { type: "idle", outlet: null };
    return readCachedDisplay() ?? { type: "idle", outlet: null };
  });
  const [qr, setQr] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const lastAt = useRef<string>("");

  const apply = useCallback((next: DisplayMsg) => {
    setMsg(next);
    setError(null);
    const code = next.type === "paid" ? next.qr : next.type === "paying" && next.pay?.state === "waiting" ? next.pay.qr : null;
    if (code) void QRCode.toDataURL(code, { margin: 1, width: 480 }).then(setQr);
    else setQr(null);
  }, []);

  const pull = useCallback(async () => {
    const outletId = token ? null : (typeof window !== "undefined" ? window.localStorage.getItem(OUTLET_KEY) : null);
    const terminalKey = token ? null : (typeof window !== "undefined" ? getTerminalKey() : null);
    try {
      // Сначала этот терминал (тот же браузер), если сессии ещё нет — последнее состояние точки (другой телефон того же сотрудника).
      const got = await fetchState({ token, outletId, terminalKey })
        ?? (!token ? await fetchState({ outletId: outletId || undefined }) : null);
      if (!got) {
        if (token) setError("Ссылка истекла или неверна. Откройте новый код в меню кассы.");
        return;
      }
      if (got.updatedAt && got.updatedAt === lastAt.current) return;
      if (got.updatedAt) lastAt.current = got.updatedAt;
      apply(got.state);
    } catch { /* сеть: оставляем то, что уже на экране */ }
  }, [token, apply]);

  useEffect(() => {
    const first = window.setTimeout(() => void pull(), 0);
    const poll = window.setInterval(() => void pull(), POLL_MS);
    const ch = displayChannel();
    if (ch) ch.onmessage = (e: MessageEvent<DisplayMsg>) => { if (parseDisplayMsg(e.data)) apply(e.data); };
    const onShow = () => void pull();
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("pageshow", onShow);
    window.addEventListener("focus", onShow);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(poll);
      ch?.close();
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("pageshow", onShow);
      window.removeEventListener("focus", onShow);
    };
  }, [pull, apply]);

  return (
    <div className="relative flex h-dvh flex-col bg-background text-foreground">
      <button type="button" className="absolute top-3 right-3 rounded-lg p-2 text-muted-foreground opacity-40 hover:opacity-100" onClick={() => document.documentElement.requestFullscreen?.()} aria-label="Во весь экран"><Maximize className="size-5" /></button>
      {error && msg.type === "idle" && <div className="absolute bottom-6 inset-x-6 text-center text-sm text-muted-foreground">{error}</div>}
      {msg.type === "idle" && (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
          <div className="text-5xl font-semibold tracking-tight sm:text-7xl">ХЛЕБНО</div>
          <div className="text-lg text-muted-foreground sm:text-2xl">Добро пожаловать{msg.outlet ? ` · ${msg.outlet}` : ""}</div>
        </div>
      )}
      {msg.type === "paying" && msg.pay && <PayScreen pay={msg.pay} totalKop={msg.totalKop} qr={qr} />}
      {(msg.type === "cart" || (msg.type === "paying" && !msg.pay)) && (
        <div className="flex min-h-0 flex-1 flex-col p-6 sm:p-10">
          <div className="mb-4 text-sm font-medium text-muted-foreground sm:text-base">{msg.type === "paying" ? "Идёт оплата" : "Ваш заказ"}</div>
          <div className="min-h-0 flex-1 overflow-hidden">
            {msg.lines.slice(-10).map((l, i) => (
              <div key={i} className="flex items-baseline justify-between gap-6 border-b py-3 text-xl sm:text-3xl">
                <span className="min-w-0 truncate">{l.name} <span className="text-base text-muted-foreground sm:text-xl">× {l.qty}</span></span>
                <span className="num shrink-0 font-medium">{formatRub(l.amountKop)}</span>
              </div>
            ))}
          </div>
          {"discountKop" in msg && msg.discountKop > 0 && <div className="flex justify-between pt-4 text-xl text-olive sm:text-2xl"><span>Скидка</span><span className="num">−{formatRub(msg.discountKop)}</span></div>}
          <div className="flex items-end justify-between pt-4">
            <span className="text-2xl text-muted-foreground sm:text-3xl">{msg.type === "paying" ? "К оплате" : "К оплате"}</span>
            <span className="num text-6xl font-semibold tracking-tight sm:text-8xl">{formatRub(msg.totalKop)}</span>
          </div>
        </div>
      )}
      {msg.type === "paid" && (
        <div className="flex flex-1 flex-col items-center justify-center gap-6 p-6 text-center">
          <div className="text-5xl font-semibold sm:text-7xl">Спасибо!</div>
          {msg.changeKop > 0 && <div className="text-2xl sm:text-4xl">Ваша сдача <span className="num font-semibold text-olive">{formatRub(msg.changeKop)}</span></div>}
          {qr && (
            <div className="grid justify-items-center gap-2">
              {/* eslint-disable-next-line @next/next/no-img-element -- QR-код из data URL */}
              <img src={qr} alt="QR-код чека" className="size-56 rounded-xl bg-white p-2 sm:size-72" />
              <div className="text-sm text-muted-foreground sm:text-base">Отсканируйте, чтобы проверить чек в приложении ФНС{msg.emulated ? " (демо: чек не фискальный)" : ""}</div>
            </div>
          )}
        </div>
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
