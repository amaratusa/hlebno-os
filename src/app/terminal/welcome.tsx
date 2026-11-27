"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Delete, KeyRound, Loader2, LogIn, MonitorOff, ShieldCheck } from "lucide-react";
import { api, ApiError } from "@/lib/api-client";
import { formatRub } from "@/lib/money";
import { posColor } from "@/lib/pos/colors";
import { cn } from "@/lib/utils";

type Cashier = { id: string; name: string; role: string };
interface State { terminal: { id: string; name: string; outletName: string; idleLockMin: number } | null; cashiers: Cashier[]; demo: boolean }

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("");

function Clock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const tick = () => setNow(new Date());
    const first = setTimeout(tick, 0);
    const t = setInterval(tick, 10_000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, []);
  if (!now) return <div className="h-12" aria-hidden />;
  return (
    <div className="text-right">
      <div className="num text-3xl font-semibold leading-none tracking-tight sm:text-5xl">{now.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" })}</div>
      <div className="mt-1 text-xs text-muted-foreground sm:text-sm">{now.toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Moscow" })}</div>
    </div>
  );
}

/**
 * Выключение режима кассы — только руководитель. Если он уже вошёл на этой кассе («Вход для руководителя»), достаточно подтвердить;
 * иначе он вводит свои email и пароль. Сервер проверяет права сам: кассир по PIN выключить режим не может.
 */
function TurnOffPanel({ managerSignedIn, demoEmail, onClose }: { managerSignedIn: boolean; demoEmail: string | null; onClose: () => void }) {
  const [email, setEmail] = useState(demoEmail ?? "");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      if (managerSignedIn) await api("DELETE", "/terminal");
      else await api("POST", "/terminal/off", { email, password });
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- браузер снова обычный, полная перезагрузка
      window.location.href = "/login";
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Нет связи с сервером");
      setPassword("");
      setBusy(false);
    }
  }
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4" role="dialog" aria-modal="true" aria-label="Выключить режим кассы">
      <form onSubmit={submit} className="w-full max-w-sm rounded-2xl border bg-card p-5 text-card-foreground shadow-xl">
        <div className="flex items-center gap-2 text-base font-semibold"><MonitorOff className="size-5" /> Выключить режим кассы</div>
        <p className="mt-2 text-sm text-muted-foreground">
          {managerSignedIn
            ? "Этот браузер перестанет быть кассой точки: экран «Добро пожаловать» и вход по PIN здесь отключатся."
            : "Только для руководителя: владелец, управляющий или администратор подтверждают своим email и паролем."}
        </p>
        {!managerSignedIn && (
          <div className="mt-4 grid gap-3">
            <label className="grid gap-1 text-sm">Email руководителя
              <input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} className="h-11 rounded-lg border bg-background px-3 text-base" />
            </label>
            <label className="grid gap-1 text-sm">Пароль
              <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} className="h-11 rounded-lg border bg-background px-3 text-base" />
            </label>
            {demoEmail && <p className="text-xs text-muted-foreground">Демо: гостевой вход — владелец; пароль указан на странице входа.</p>}
          </div>
        )}
        {error && <p role="alert" className="mt-3 rounded-lg bg-destructive/15 px-3 py-2 text-sm text-destructive">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="h-11 rounded-xl border px-4 text-sm">Отмена</button>
          <button type="submit" disabled={busy} className="flex h-11 items-center gap-2 rounded-xl bg-destructive px-4 text-sm font-medium text-white disabled:opacity-50">
            {busy && <Loader2 className="size-4 animate-spin" />} Выключить
          </button>
        </div>
      </form>
    </div>
  );
}

export function TerminalWelcome({ state, closed, signedInAs, managerSignedIn = false, demoManagerEmail = null }: {
  state: State; closed: { number: number | null; netKop: number | null } | null; signedInAs: string | null; managerSignedIn?: boolean; demoManagerEmail?: string | null;
}) {
  const [turnOff, setTurnOff] = useState(false);
  const [who, setWho] = useState<Cashier | null>(null);
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const t = state.terminal;

  const submit = useCallback(async (value: string) => {
    if (!who || value.length < 4 || busy) return;
    setBusy(true); setError(null);
    try {
      await api("POST", "/terminal/login", { userId: who.id, pin: value });
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- полная загрузка кассы под новой сессией
      window.location.href = "/pos";
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Нет связи с сервером");
      setPin("");
      setBusy(false);
    }
  }, [who, busy]);

  const press = useCallback((k: string) => {
    setError(null);
    if (k === "back") setPin((p) => p.slice(0, -1));
    else if (k === "clear") setPin("");
    else setPin((p) => (p.length >= 6 ? p : p + k));
  }, []);

  // Ввод PIN с клавиатуры кассового компьютера.
  useEffect(() => {
    if (!who) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === "Backspace") press("back");
      else if (e.key === "Escape") { setWho(null); setPin(""); }
      else if (e.key === "Enter") void submit(pin);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [who, pin, press, submit]);

  return (
    <div className="dark">
      <div className="flex min-h-dvh flex-col bg-background text-foreground">
        <header className="flex items-start justify-between gap-4 px-4 pt-4 sm:px-8 sm:pt-6">
          <div className="flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-xl bg-olive text-lg font-bold text-olive-foreground sm:size-12 sm:text-xl">Х</span>
            <div className="min-w-0">
              <div className="text-base font-semibold tracking-tight sm:text-lg">ХЛЕБНО</div>
              <div className="truncate text-xs text-muted-foreground sm:text-sm">{t ? `Касса · ${t.outletName}` : "Касса точки"}</div>
            </div>
          </div>
          <Clock />
        </header>

        <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-4 py-5 sm:px-8 sm:py-8">
          {closed && (
            <div className="mb-5 rounded-xl border border-olive/40 bg-olive/10 px-4 py-3 text-sm" role="status">
              <span className="font-medium">Смена{closed.number ? ` №${closed.number}` : ""} закрыта{closed.netKop != null ? `, выручка ${formatRub(closed.netKop)}` : ""}.</span>{" "}
              <span className="text-muted-foreground">Вы вышли из системы — касса готова к следующей смене.</span>
            </div>
          )}

          {!t ? (
            <div className="m-auto max-w-md rounded-2xl border bg-card p-6 text-center">
              <MonitorOff className="mx-auto mb-3 size-8 text-muted-foreground" />
              <h1 className="text-lg font-semibold">Этот компьютер не отмечен как касса точки</h1>
              <p className="mt-2 text-sm text-muted-foreground">Руководитель может включить режим кассы в ХЛЕБНО OS: «Настройки → Кассы точек» или в меню кассы.</p>
              <Link href="/login" className="mt-4 inline-flex h-11 items-center gap-2 rounded-xl bg-primary px-5 text-sm font-medium text-primary-foreground"><LogIn className="size-4" /> Войти в ХЛЕБНО OS</Link>
            </div>
          ) : (
            <div className="grid flex-1 gap-6 lg:grid-cols-[1fr_380px] lg:items-start">
              <section className={cn(who && "hidden lg:block")} aria-label="Кассиры">
                <h1 className="text-2xl font-semibold tracking-tight sm:text-4xl">Добро пожаловать</h1>
                <p className="mt-1 text-sm text-muted-foreground sm:text-base">Нажмите своё имя и введите PIN</p>
                {state.cashiers.length === 0 ? (
                  <p className="mt-6 rounded-xl border border-dashed p-5 text-sm text-muted-foreground">На этой точке ещё нет кассиров с PIN. Руководитель задаёт PIN в кассе: меню → «PIN для кассы».</p>
                ) : (
                  <ul className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
                    {state.cashiers.map((c, i) => (
                      <li key={c.id}>
                        <button
                          type="button"
                          onClick={() => { setWho(c); setPin(""); setError(null); }}
                          className={cn("flex w-full flex-col items-start gap-3 rounded-2xl border bg-card p-4 text-left transition-colors hover:bg-muted active:scale-[0.98]", who?.id === c.id && "border-olive ring-2 ring-olive/40")}
                        >
                          <span className="grid size-12 place-items-center rounded-full text-base font-semibold text-black/80" style={{ background: posColor(null, i) }}>{initials(c.name)}</span>
                          <span className="min-w-0">
                            <span className="block truncate text-base font-medium">{c.name}</span>
                            <span className="block truncate text-xs text-muted-foreground">{c.role}</span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className={cn("rounded-2xl border bg-card p-4 sm:p-5", !who && "hidden lg:block")} aria-label="PIN">
                {who ? (
                  <>
                    <button type="button" className="mb-3 flex items-center gap-1.5 text-sm text-muted-foreground lg:hidden" onClick={() => { setWho(null); setPin(""); }}><ArrowLeft className="size-4" /> Другой сотрудник</button>
                    <div className="text-sm text-muted-foreground">Вход на кассу</div>
                    <div className="truncate text-xl font-semibold">{who.name}</div>
                    <div className="my-5 flex justify-center gap-3" aria-label={`Введено цифр: ${pin.length}`}>
                      {[0, 1, 2, 3, 4, 5].map((i) => <span key={i} className={cn("size-4 rounded-full border-2", i < pin.length ? "border-foreground bg-foreground" : "border-muted-foreground/40", i >= 4 && i >= pin.length && "opacity-40")} />)}
                    </div>
                    {error && <p role="alert" className="mb-3 rounded-lg bg-destructive/15 px-3 py-2 text-sm text-destructive">{error}</p>}
                    <div className="grid grid-cols-3 gap-2">
                      {["1", "2", "3", "4", "5", "6", "7", "8", "9", "clear", "0", "back"].map((k) => (
                        <button key={k} type="button" onClick={() => press(k)} aria-label={k === "back" ? "Стереть" : k === "clear" ? "Очистить" : k}
                          className="flex h-16 items-center justify-center rounded-xl border bg-background text-2xl font-medium tabular-nums transition-colors hover:bg-muted active:scale-[0.98]">
                          {k === "back" ? <Delete className="size-6" /> : k === "clear" ? <span className="text-sm text-muted-foreground">C</span> : k}
                        </button>
                      ))}
                    </div>
                    <button type="button" disabled={pin.length < 4 || busy} onClick={() => void submit(pin)}
                      className="mt-3 flex h-14 w-full items-center justify-center gap-2 rounded-xl bg-olive text-lg font-medium text-olive-foreground disabled:opacity-50">
                      {busy ? <Loader2 className="size-5 animate-spin" /> : <KeyRound className="size-5" />} Войти в кассу
                    </button>
                  </>
                ) : (
                  <div className="flex min-h-72 flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground">
                    <KeyRound className="size-8 opacity-60" />
                    <p>Выберите себя в списке слева,<br />затем введите PIN</p>
                  </div>
                )}
              </section>
            </div>
          )}
        </main>

        {t && (
          <footer className="flex flex-col gap-3 border-t px-4 py-4 text-sm sm:flex-row sm:items-center sm:justify-between sm:px-8">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <Link href="/login?manager=1" className="inline-flex items-center gap-1.5 font-medium underline-offset-2 hover:underline"><ShieldCheck className="size-4" /> Вход для руководителя</Link>
              {signedInAs && <span className="text-muted-foreground">В системе: {signedInAs} · <Link href="/" className="underline underline-offset-2">продолжить</Link></span>}
              <button type="button" onClick={() => setTurnOff(true)} className="text-muted-foreground underline-offset-2 hover:underline">Выключить режим кассы (руководитель)</button>
            </div>
            <div className="text-xs text-muted-foreground">
              {state.demo ? "Демо: PIN Анна — 2468, Марина — 1357, Продавец (демо) — 1111. Выключить режим — «Вход для руководителя» гостем" : `${t.name}${t.idleLockMin ? ` · блокировка через ${t.idleLockMin} мин простоя` : ""}`}
            </div>
          </footer>
        )}
        {turnOff && <TurnOffPanel managerSignedIn={managerSignedIn} demoEmail={demoManagerEmail} onClose={() => setTurnOff(false)} />}
      </div>
    </div>
  );
}
