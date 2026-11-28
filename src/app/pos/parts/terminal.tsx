"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, Loader2, Lock, LogOut, MessagesSquare, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { api, ApiError } from "@/lib/api-client";
import { IDLE_LOCK_OPTIONS } from "@/lib/pos/terminal";
import { cn } from "@/lib/utils";
import { Numpad } from "./numpad";
import { BigButton } from "./dialogs";

const ACTIVITY_EVENTS: (keyof WindowEventMap)[] = ["pointerdown", "keydown", "touchstart", "wheel"];

/**
 * Раздел системы поверх кассы: шторка справа (на телефоне — на весь экран) с разделом во фрейме.
 * Чек и состояние кассы под шторкой не теряются. Действия внутри фрейма тоже считаются активностью кассира.
 */
export function SidePanel({ panel, onClose, onActivity }: { panel: { title: string; href: string } | null; onClose: () => void; onActivity: () => void }) {
  const [loading, setLoading] = useState(true);
  const frame = useRef<HTMLIFrameElement>(null);
  const href = panel?.href ?? null;
  const [prevHref, setPrevHref] = useState(href);
  if (href !== prevHref) { setPrevHref(href); setLoading(true); }

  function attach() {
    setLoading(false);
    try {
      const w = frame.current?.contentWindow;
      if (!w) return;
      for (const e of ACTIVITY_EVENTS) w.addEventListener(e, onActivity, { passive: true });
      // Esc внутри раздела тоже возвращает в кассу (если в разделе не открыт свой диалог).
      w.addEventListener("keydown", (e) => { if (e.key === "Escape" && !w.document.querySelector("[role=dialog], [role=alertdialog], [role=menu]")) onClose(); });
    } catch { /* другой источник — пропускаем */ }
  }

  return (
    <Sheet open={!!panel} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" showCloseButton={false} className="w-full min-w-0 gap-0 overflow-hidden p-0 data-[side=right]:w-full data-[side=right]:max-w-none data-[side=right]:sm:max-w-[560px] lg:data-[side=right]:max-w-[640px]">
        <div className="flex h-12 shrink-0 items-center gap-2 border-b px-2 sm:px-3">
          <Button variant="ghost" className="h-9 gap-1.5 px-2" onClick={onClose} aria-label="Вернуться в кассу"><ArrowLeft /> Касса</Button>
          <SheetTitle className="min-w-0 flex-1 truncate text-base">{panel?.title}</SheetTitle>
          <Button variant="ghost" size="icon" className="size-9" onClick={onClose} aria-label="Закрыть"><X /></Button>
        </div>
        <div className="relative min-h-0 flex-1">
          {loading && <div className="absolute inset-0 flex items-center justify-center"><Loader2 className="size-6 animate-spin text-muted-foreground" /></div>}
          {href && <iframe ref={frame} key={href} src={href} title={panel?.title} onLoad={attach} className={cn("h-full w-full border-0 bg-background", loading && "opacity-0")} />}
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** Счётчик непрочитанных для шапки кассы и всплывающее уведомление о новом сообщении. */
export function useUnreadMessages(enabled: boolean, demo: boolean, onOpen: () => void) {
  const [unread, setUnread] = useState(0);
  const prev = useRef<number | null>(null);
  const openRef = useRef(onOpen);
  useEffect(() => { openRef.current = onOpen; }, [onOpen]);
  useEffect(() => {
    if (!enabled) return;
    let stop = false;
    const tick = async () => {
      try {
        const { total } = await api<{ total: number }>("GET", "/messenger/unread");
        if (stop) return;
        if (prev.current !== null && total > prev.current) {
          toast(total - prev.current === 1 ? "Новое сообщение" : `Новых сообщений: ${total - prev.current}`, {
            icon: <MessagesSquare className="size-4" />, duration: 6000,
            action: { label: "Открыть", onClick: () => openRef.current() },
          });
        }
        prev.current = total;
        setUnread(total);
      } catch { /* сеть: повторим */ }
    };
    const first = setTimeout(() => void tick(), 500);
    // На демо-стенде опрос реже (как и счётчик в меню системы).
    const t = setInterval(() => void tick(), demo ? 60_000 : 30_000);
    window.addEventListener("hos:unread-refresh", tick);
    return () => { stop = true; clearTimeout(first); clearInterval(t); window.removeEventListener("hos:unread-refresh", tick); };
  }, [enabled, demo]);
  return unread;
}

/** Экран блокировки кассы точки после простоя: тот же кассир вводит PIN, чек сохраняется. */
export function TerminalLock({ name, hasPin, onUnlocked, onSwitch }: { name: string; hasPin: boolean; onUnlocked: () => void; onSwitch: () => void }) {
  const [pin, setPin] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit() {
    setBusy(true); setError(null);
    try {
      await api("POST", "/terminal/unlock", hasPin ? { pin } : { password });
      setPin(""); setPassword("");
      onUnlocked();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Нет связи с сервером");
      setPin("");
      if (e instanceof ApiError && e.status === 401) onSwitch();
    } finally { setBusy(false); }
  }
  useEffect(() => {
    if (!hasPin) return;
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) setPin((p) => (p.length >= 6 ? p : p + e.key));
      else if (e.key === "Backspace") setPin((p) => p.slice(0, -1));
      else if (e.key === "Enter" && pin.length >= 4) void submit();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-background/97 p-4 backdrop-blur-md" role="dialog" aria-modal="true" aria-label="Касса заблокирована">
      <div className="w-full max-w-sm rounded-2xl border bg-card p-5 shadow-lg">
        <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><Lock className="size-3.5" /> Касса заблокирована из-за простоя</div>
        <h2 className="truncate text-xl font-semibold">{name}</h2>
        <p className="mb-3 text-sm text-muted-foreground">{hasPin ? "Введите PIN, чтобы продолжить. Чек сохранён." : "Введите пароль, чтобы продолжить."}</p>
        {hasPin ? (
          <>
            <div className="my-3 flex justify-center gap-3" aria-label={`Введено цифр: ${pin.length}`}>
              {[0, 1, 2, 3, 4, 5].map((i) => <span key={i} className={cn("size-3.5 rounded-full border", i < pin.length ? "border-foreground bg-foreground" : "border-muted-foreground/40", i >= 4 && i >= pin.length && "opacity-40")} />)}
            </div>
            <Numpad value={pin} onChange={(v) => { setError(null); setPin(v); }} maxLength={6} />
          </>
        ) : (
          <Input type="password" autoFocus autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && password) void submit(); }} placeholder="Пароль" className="h-11" />
        )}
        {error && <p role="alert" className="mt-3 rounded-lg bg-destructive/15 px-3 py-2 text-sm text-destructive">{error}</p>}
        <BigButton className="mt-3 w-full" disabled={busy || (hasPin ? pin.length < 4 : !password)} onClick={() => void submit()}>{busy && <Loader2 className="animate-spin" />}Продолжить работу</BigButton>
        <Button variant="ghost" className="mt-2 w-full" onClick={onSwitch}><LogOut /> Другой кассир</Button>
      </div>
    </div>
  );
}

/** Сделать этот браузер кассой точки (для руководителя; на демо — для гостя). */
export function MakeTerminalDialog({ open, outlet, onClose, onDone }: { open: boolean; outlet: { id: string; name: string } | null; onClose: () => void; onDone: () => void }) {
  const [idle, setIdle] = useState(5);
  const [busy, setBusy] = useState(false);
  async function save() {
    if (!outlet) return;
    setBusy(true);
    try {
      await api("POST", "/pos/terminals", { outletId: outlet.id, idleLockMin: idle });
      onDone();
    } catch (e) { toast.error(e instanceof ApiError ? e.message : "Не удалось"); } finally { setBusy(false); }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Сделать этот браузер кассой точки</DialogTitle>
          <DialogDescription>
            Точка: {outlet?.name}. После этого на этом компьютере при запуске будет экран «Добро пожаловать» со списком кассиров: кассир нажимает своё имя, вводит PIN и сразу попадает в кассу.
            После закрытия смены система сама выходит из профиля. Руководитель входит по кнопке «Вход для руководителя».
          </DialogDescription>
        </DialogHeader>
        <label className="grid gap-1.5 text-sm">
          <span className="text-muted-foreground">Блокировать кассу при простое</span>
          <select className="h-10 rounded-xl border bg-background px-3" value={idle} onChange={(e) => setIdle(Number(e.target.value))}>
            {IDLE_LOCK_OPTIONS.map((m) => <option key={m} value={m}>{m === 0 ? "Не блокировать" : `через ${m} мин`}</option>)}
          </select>
        </label>
        <BigButton disabled={busy || !outlet} onClick={() => void save()}>{busy && <Loader2 className="animate-spin" />}Включить режим кассы</BigButton>
      </DialogContent>
    </Dialog>
  );
}
