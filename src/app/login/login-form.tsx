"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, ApiError } from "@/lib/api-client";

export function LoginForm({ initialStep, next = "/" }: { initialStep: "password" | "2fa"; next?: "/" | "/pos" }) {
  const [step, setStep] = useState(initialStep);
  const [backup, setBackup] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (step === "password") {
        const r = await api<{ twoFactorRequired: boolean }>("POST", "/auth/login", { email, password });
        if (r.twoFactorRequired) {
          setStep("2fa");
          return;
        }
      } else {
        if (backup) await api("POST", "/auth/2fa/backup", { code });
        else await api("POST", "/auth/2fa/verify", { code });
      }
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- полная перезагрузка сбрасывает клиентское состояние после смены сессии
      window.location.href = next;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось войти");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-4 rounded-xl border bg-card p-5" noValidate>
      <h1 className="text-lg font-semibold">{step === "password" ? "Вход" : "Код подтверждения"}</h1>
      {step === "password" ? (
        <>
          <div className="grid gap-1.5">
            <Label htmlFor="email">Email</Label>
            <Input id="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="password">Пароль</Label>
            <Input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </div>
        </>
      ) : (
        <div className="grid gap-1.5">
          <Label htmlFor="code">{backup ? "Резервный код (xxxx-xxxx)" : "Код из приложения-аутентификатора"}</Label>
          {backup ? (
            <Input id="code" autoComplete="one-time-code" maxLength={9} value={code} onChange={(e) => setCode(e.target.value.trim())} className="num text-center text-lg tracking-widest" autoFocus />
          ) : (
            <Input id="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} className="num text-center text-lg tracking-[0.4em]" autoFocus />
          )}
          <button type="button" className="justify-self-start text-xs text-muted-foreground underline-offset-2 hover:underline" onClick={() => { setBackup(!backup); setCode(""); setError(null); }}>
            {backup ? "Ввести код из приложения" : "Нет доступа к приложению? Войти по резервному коду"}
          </button>
        </div>
      )}
      {error && <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-destructive">{error}</p>}
      <Button type="submit" disabled={busy}>{busy ? "Проверяем…" : step === "password" ? "Войти" : "Подтвердить"}</Button>
      {step === "password" && <Link href="/forgot-password" className="justify-self-center text-sm text-muted-foreground underline-offset-2 hover:underline">Забыли пароль?</Link>}
    </form>
  );
}
