"use client";

import Link from "next/link";
import { useState } from "react";
import QRCode from "qrcode";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, ApiError } from "@/lib/api-client";
import { humanizeApiMessage, humanizeFieldError } from "@/lib/validation-messages";

export function LoginForm({ initialStep, next = "/" }: { initialStep: "password" | "2fa" | "setup"; next?: string }) {
  const [step, setStep] = useState(initialStep);
  const [enrollment, setEnrollment] = useState<{ secret: string; uri: string; qr: string } | null>(null);
  const [backup, setBackup] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string; code?: string }>({});
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setFieldErrors({});
    if (step === "password") {
      const next: { email?: string; password?: string } = {};
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) next.email = "Укажите корректный email";
      if (!password) next.password = "Введите пароль";
      if (next.email || next.password) {
        setFieldErrors(next);
        queueMicrotask(() => document.getElementById(next.email ? "email" : "password")?.focus());
        return;
      }
    }
    setBusy(true);
    try {
      if (step === "password") {
        const r = await api<{ twoFactorRequired: boolean; twoFactorSetupRequired?: boolean }>("POST", "/auth/login", { email, password });
        if (r.twoFactorSetupRequired) {
          setStep("setup");
          return;
        }
        setPassword("");
        if (r.twoFactorRequired) {
          setStep("2fa");
          return;
        }
      } else if (step === "setup") {
        if (!enrollment) {
          const r = await api<{ secret: string; otpauthUri: string }>("POST", "/auth/2fa/setup", { password });
          setPassword("");
          setEnrollment({ secret: r.secret, uri: r.otpauthUri, qr: await QRCode.toDataURL(r.otpauthUri, { margin: 1, width: 192 }) });
          return;
        }
        await api("POST", "/auth/2fa/enable", { code });
      } else {
        if (backup) await api("POST", "/auth/2fa/backup", { code });
        else await api("POST", "/auth/2fa/verify", { code });
      }
      window.location.href = next;
    } catch (err) {
      if (err instanceof ApiError) {
        const fe = err.details?.fieldErrors;
        setFieldErrors({
          email: fe?.email?.[0] ? humanizeFieldError("email", fe.email[0], "Email") : undefined,
          password: fe?.password?.[0] ? humanizeFieldError("password", fe.password[0], "Пароль") : undefined,
          code: fe?.code?.[0] ? humanizeFieldError("code", fe.code[0], "Код") : undefined,
        });
        setError(humanizeApiMessage(err.message));
      } else setError("Не удалось войти");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-4 rounded-xl border bg-card p-5" noValidate>
      <h1 className="text-lg font-semibold">{step === "password" ? "Вход" : step === "setup" ? "Настройка защиты" : "Код подтверждения"}</h1>
      {step === "password" ? (
        <>
          <div className="grid gap-1.5">
            <Label htmlFor="email">Email</Label>
            <Input id="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={!!fieldErrors.email || undefined} aria-describedby={fieldErrors.email ? "email-err" : undefined} required autoFocus />
            {fieldErrors.email && <p id="email-err" className="text-xs text-destructive">{fieldErrors.email}</p>}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="password">Пароль</Label>
            <Input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} aria-invalid={!!fieldErrors.password || undefined} aria-describedby={fieldErrors.password ? "password-err" : undefined} required />
            {fieldErrors.password && <p id="password-err" className="text-xs text-destructive">{fieldErrors.password}</p>}
          </div>
        </>
      ) : step === "setup" ? (
        <div className="grid gap-2">
          <p className="text-sm text-muted-foreground">Для этой роли вход без второго фактора закрыт. Настройте приложение-аутентификатор.</p>
          {enrollment ? <>
            {/* eslint-disable-next-line @next/next/no-img-element -- локальный QR из ключа */}
            <img src={enrollment.qr} alt="QR-код аутентификатора" className="size-40 rounded bg-white" />
            <p className="text-xs">На том же телефоне скопируйте ключ в приложение или откройте ссылку настройки:</p>
            <code className="break-all select-all rounded bg-muted p-2 text-sm">{enrollment.secret}</code>
            <a href={enrollment.uri} className="text-sm underline">Открыть в приложении</a>
            <Label htmlFor="enrollment-code">Код из приложения</Label>
            <Input id="enrollment-code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} />
          </> : <>
            <Label htmlFor="setup-password">Подтвердите пароль</Label>
            <Input id="setup-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </>}
        </div>
      ) : (
        <div className="grid gap-1.5">
          <Label htmlFor="code">{backup ? "Резервный код (xxxx-xxxx)" : "Код из приложения-аутентификатора"}</Label>
          {backup ? (
            <Input id="code" autoComplete="one-time-code" maxLength={9} value={code} onChange={(e) => setCode(e.target.value.trim())} aria-invalid={!!fieldErrors.code || undefined} className="num text-center text-lg tracking-widest" autoFocus />
          ) : (
            <Input id="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} aria-invalid={!!fieldErrors.code || undefined} className="num text-center text-lg tracking-[0.4em]" autoFocus />
          )}
          {fieldErrors.code && <p className="text-xs text-destructive">{fieldErrors.code}</p>}
          <button type="button" className="justify-self-start text-xs text-muted-foreground underline-offset-2 hover:underline" onClick={() => { setBackup(!backup); setCode(""); setError(null); setFieldErrors({}); }}>
            {backup ? "Ввести код из приложения" : "Нет доступа к приложению? Войти по резервному коду"}
          </button>
        </div>
      )}
      {error && <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-destructive">{error}</p>}
      <Button type="submit" disabled={busy}>{busy ? "Проверяем…" : step === "password" ? "Войти" : step === "setup" && !enrollment ? "Получить ключ" : "Подтвердить"}</Button>
      {step !== "password" && <button type="button" className="text-sm underline" onClick={async () => {
        try {
          await api("POST", "/auth/logout");
        } catch { /* the pending session may have already expired */ }
        setEnrollment(null); setPassword(""); setCode(""); setError(null); setFieldErrors({}); setStep("password");
      }}>Начать вход заново</button>}
      {step === "password" && <Link href="/forgot-password" className="justify-self-center text-sm text-muted-foreground underline-offset-2 hover:underline">Забыли пароль?</Link>}
    </form>
  );
}
