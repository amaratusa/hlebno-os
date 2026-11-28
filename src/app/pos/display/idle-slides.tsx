"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Flame, Sparkles } from "lucide-react";
import { formatRub } from "@/lib/money";
import { posColor } from "@/lib/pos/colors";
import type { DisplayContent, ProductSlide, QrSlide } from "@/lib/pos/display-content";
import { cn } from "@/lib/utils";

/** Чем экран просит у сервера контент и фото: по ссылке (token) или по ключу терминала. */
export type DisplayAuth = { token?: string | null; terminalKey?: string | null };
export const authQuery = (a: DisplayAuth) => (a.token ? `token=${encodeURIComponent(a.token)}` : `terminalKey=${encodeURIComponent(a.terminalKey ?? "")}`);

/** QR-картинки по ссылкам (рисуем в браузере; ссылки приходят из настроек точки). */
function useQr(urls: string[]) {
  const key = urls.join("\n");
  const [map, setMap] = useState<Record<string, string>>({});
  useEffect(() => {
    let cancel = false;
    const list = key ? key.split("\n") : [];
    void Promise.all(list.map(async (u) => [u, await QRCode.toDataURL(u, { margin: 1, width: 640 })] as const)).then((pairs) => { if (!cancel) setMap(Object.fromEntries(pairs)); });
    return () => { cancel = true; };
  }, [key]);
  return map;
}

const host = (url: string) => { try { return new URL(url).host; } catch { return url; } };

/** Заставка без чека: хиты и новинки с ценами, QR на предзаказ и соцсети. Плавная смена слайдов, ориентация любая. */
export function IdleSlides({ content, auth, outlet }: { content: DisplayContent; auth: DisplayAuth; outlet: string | null }) {
  const slides = content.slides;
  const [i, setI] = useState(0);
  const secs = content.settings.slideSeconds;
  const urls = [...slides.flatMap((s) => (s.slide === "qr" ? [s.url] : [])), ...(content.corner ? [content.corner.url] : [])];
  const qr = useQr([...new Set(urls)]);

  useEffect(() => {
    if (slides.length < 2) return;
    const t = window.setInterval(() => setI((x) => x + 1), secs * 1000);
    return () => window.clearInterval(t);
  }, [slides.length, secs]);

  const cur = slides.length ? i % slides.length : 0;
  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden" data-testid="idle-slides">
      <div className="absolute left-6 top-5 z-20 flex items-baseline gap-3 sm:left-10 sm:top-7">
        <span className="text-2xl font-semibold tracking-tight sm:text-3xl">ХЛЕБНО</span>
        {outlet && <span className="text-sm text-muted-foreground sm:text-base">{outlet}</span>}
      </div>
      <div className="relative min-h-0 flex-1">
        {slides.map((s, idx) => (
          <div key={`${s.slide}-${s.id}`} aria-hidden={idx !== cur} data-slide={idx === cur ? "active" : undefined}
            className={cn("absolute inset-0 transition-opacity duration-1000 ease-in-out", idx === cur ? "opacity-100" : "pointer-events-none opacity-0")}>
            {s.slide === "product" ? <ProductView s={s} auth={auth} corner={content.corner ? { ...content.corner, img: qr[content.corner.url] } : null} /> : <QrView s={s} img={qr[s.url]} />}
          </div>
        ))}
      </div>
      {slides.length > 1 && (
        <div className="absolute inset-x-0 bottom-4 z-20 flex flex-col items-center gap-2" aria-hidden>
          <div className="flex gap-1.5">{slides.map((s, idx) => <span key={`${s.slide}-${s.id}`} className={cn("h-1.5 rounded-full transition-all duration-500", idx === cur ? "w-6 bg-foreground/70" : "w-1.5 bg-foreground/20")} />)}</div>
        </div>
      )}
    </div>
  );
}

function ProductView({ s, auth, corner }: { s: ProductSlide; auth: DisplayAuth; corner: { label: string; url: string; placeholder: boolean; img?: string } | null }) {
  const color = posColor(s.color, s.name.length);
  const hit = s.tag === "hit";
  return (
    <div className="flex h-full portrait:flex-col landscape:flex-row">
      <div className="relative portrait:h-[48%] landscape:w-1/2" style={{ background: `linear-gradient(135deg, ${color}, color-mix(in oklch, ${color} 55%, black))` }}>
        {s.photoId ? (
          // eslint-disable-next-line @next/next/no-img-element -- фото из защищённого API, оптимизация не нужна
          <img src={`/api/v1/pos/display/photo?id=${encodeURIComponent(s.photoId)}&${authQuery(auth)}`} alt={s.name} className="absolute inset-0 size-full object-cover" />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center" aria-hidden>
            <span className="select-none text-[clamp(8rem,38vmin,30rem)] font-semibold leading-none text-white/25">{s.name.trim().charAt(0).toUpperCase()}</span>
          </div>
        )}
      </div>
      <div className="relative flex flex-1 flex-col justify-center gap-[2.2vmin] p-[5vmin] pt-[12vmin] landscape:pt-[5vmin]">
        <div className={cn("flex w-fit items-center gap-2 rounded-full px-4 py-1.5 text-[clamp(1rem,2.4vmin,1.75rem)] font-medium", hit ? "bg-warning-soft text-foreground" : "bg-olive-soft text-olive dark:bg-olive/20")}>
          {hit ? <Flame className="size-[1.2em]" /> : <Sparkles className="size-[1.2em]" />}{hit ? "Хит продаж" : "Новинка"}
        </div>
        <div className="text-[clamp(2.25rem,7.2vmin,6.5rem)] font-semibold leading-[1.05] tracking-tight">{s.name}</div>
        {s.group && <div className="text-[clamp(1rem,2.6vmin,2rem)] text-muted-foreground">{s.group}</div>}
        <div className="num text-[clamp(2.75rem,10vmin,9rem)] font-semibold leading-none tracking-tight">{formatRub(s.priceKop)}{s.unit === "кг" && <span className="ml-2 text-[0.35em] font-normal text-muted-foreground">за кг</span>}</div>
        {corner?.img && (
          <div className="absolute bottom-[6vmin] right-[4vmin] hidden items-center gap-3 rounded-2xl border bg-card/90 p-2.5 pr-4 sm:flex portrait:bottom-[7vmin]">
            {/* eslint-disable-next-line @next/next/no-img-element -- QR из data URL */}
            <img src={corner.img} alt={`QR: ${corner.label}`} className="size-[clamp(5rem,12vmin,10rem)] rounded-lg bg-white p-1" />
            <div className="max-w-[12ch] text-[clamp(0.8rem,1.8vmin,1.25rem)] leading-tight"><div className="font-medium">{corner.label}</div>{corner.placeholder && <div className="mt-1 text-muted-foreground">Демо: ссылка-заглушка</div>}</div>
          </div>
        )}
      </div>
    </div>
  );
}

function QrView({ s, img }: { s: QrSlide; img?: string }) {
  return (
    <div className="flex h-full items-center justify-center gap-[6vmin] p-[5vmin] pt-[12vmin] portrait:flex-col landscape:flex-row landscape:pt-[5vmin]">
      <div className="flex max-w-[34ch] flex-col gap-[2vmin] portrait:items-center portrait:text-center">
        <div className="text-[clamp(1.25rem,3vmin,2.25rem)] text-muted-foreground">{s.qrKind === "preorder" ? "Предзаказ" : s.qrKind === "social" ? "Присоединяйтесь" : "Сканируйте"}</div>
        <div className="text-[clamp(2.25rem,7vmin,6rem)] font-semibold leading-[1.05] tracking-tight">{s.label}</div>
        {s.caption && <div className="text-[clamp(1.1rem,2.8vmin,2.25rem)] text-muted-foreground">{s.caption}</div>}
        <div className="text-[clamp(0.9rem,2vmin,1.5rem)] text-muted-foreground">Наведите камеру телефона на QR-код</div>
        {s.placeholder && <div className="w-fit rounded-full bg-warning-soft px-4 py-1 text-[clamp(0.85rem,1.9vmin,1.4rem)] font-medium text-foreground">Демо: ссылка-заглушка, не настоящая</div>}
      </div>
      <div className="grid justify-items-center gap-3">
        {img ? (
          // eslint-disable-next-line @next/next/no-img-element -- QR из data URL
          <img src={img} alt={`QR-код: ${s.label}`} className="size-[clamp(14rem,46vmin,38rem)] rounded-3xl bg-white p-[1.6vmin]" />
        ) : <div className="size-[clamp(14rem,46vmin,38rem)] animate-pulse rounded-3xl bg-muted" />}
        <div className="num text-[clamp(0.85rem,1.9vmin,1.4rem)] text-muted-foreground">{host(s.url)}</div>
      </div>
    </div>
  );
}
