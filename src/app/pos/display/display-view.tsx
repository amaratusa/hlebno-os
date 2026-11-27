"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Maximize } from "lucide-react";
import { formatRub } from "@/lib/money";
import { displayChannel, type DisplayMsg } from "../lib";

/** Экран покупателя: второе окно того же браузера на втором мониторе кассы. Данные приходят из окна кассы. */
export function DisplayView() {
  const [msg, setMsg] = useState<DisplayMsg>({ type: "idle", outlet: null });
  const [qr, setQr] = useState<string | null>(null);

  useEffect(() => {
    const ch = displayChannel();
    if (!ch) return;
    ch.onmessage = (e: MessageEvent<DisplayMsg>) => {
      setMsg(e.data);
      if (e.data.type === "paid" && e.data.qr) void QRCode.toDataURL(e.data.qr, { margin: 1, width: 360 }).then(setQr);
      else setQr(null);
    };
    return () => ch.close();
  }, []);

  return (
    <div className="relative flex h-dvh flex-col bg-background text-foreground">
      <button type="button" className="absolute top-3 right-3 rounded-lg p-2 text-muted-foreground opacity-40 hover:opacity-100" onClick={() => document.documentElement.requestFullscreen?.()} aria-label="Во весь экран"><Maximize className="size-5" /></button>
      {msg.type === "idle" && (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
          <div className="text-5xl font-semibold tracking-tight sm:text-7xl">ХЛЕБНО</div>
          <div className="text-lg text-muted-foreground sm:text-2xl">Добро пожаловать{msg.outlet ? ` · ${msg.outlet}` : ""}</div>
        </div>
      )}
      {msg.type === "cart" && (
        <div className="flex min-h-0 flex-1 flex-col p-6 sm:p-10">
          <div className="mb-4 text-sm font-medium text-muted-foreground sm:text-base">Ваш заказ</div>
          <div className="min-h-0 flex-1 overflow-hidden">
            {msg.lines.slice(-10).map((l, i) => (
              <div key={i} className="flex items-baseline justify-between gap-6 border-b py-3 text-xl sm:text-3xl">
                <span className="min-w-0 truncate">{l.name} <span className="text-base text-muted-foreground sm:text-xl">× {l.qty}</span></span>
                <span className="num shrink-0 font-medium">{formatRub(l.amountKop)}</span>
              </div>
            ))}
          </div>
          {msg.discountKop > 0 && <div className="flex justify-between pt-4 text-xl text-olive sm:text-2xl"><span>Скидка</span><span className="num">−{formatRub(msg.discountKop)}</span></div>}
          <div className="flex items-end justify-between pt-4">
            <span className="text-2xl text-muted-foreground sm:text-3xl">К оплате</span>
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
