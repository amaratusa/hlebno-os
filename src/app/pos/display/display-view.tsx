"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { Maximize } from "lucide-react";
import { formatRub } from "@/lib/money";
import { parseDisplayMsg, type DisplayMsg } from "@/lib/pos/display";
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
    if (next.type === "paid" && next.qr) void QRCode.toDataURL(next.qr, { margin: 1, width: 360 }).then(setQr);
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
      {(msg.type === "cart" || msg.type === "paying") && (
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
