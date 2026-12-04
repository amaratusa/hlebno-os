"use client";

import Link from "next/link";
import { useState } from "react";
import QRCode from "qrcode";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, ApiError } from "@/lib/api-client";

export function LoginForm({ initialStep, next = "/" }: { initialStep: "password" | "2fa" | "setup"; next?: "/" | "/pos" }) {
  const [step, setStep] = useState(initialStep);
  const [enrollment, setEnrollment] = useState<{ secret: string; uri: string; qr: string } | null>(null);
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
      setError(err instanceof ApiError ? err.message : "Не удалось войти");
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
            <Input id="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="password">Пароль</Label>
            <Input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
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
      <Button type="submit" disabled={busy}>{busy ? "Проверяем…" : step === "password" ? "Войти" : step === "setup" && !enrollment ? "Получить ключ" : "Подтвердить"}</Button>
      {step !== "password" && <button type="button" className="text-sm underline" onClick={async () => {
        try {
          await api("POST", "/auth/logout");
        } catch { /* the pending session may have already expired */ }
        setEnrollment(null); setPassword(""); setCode(""); setError(null); setStep("password");
      }}>Начать вход заново</button>}
      {step === "password" && <Link href="/forgot-password" className="justify-self-center text-sm text-muted-foreground underline-offset-2 hover:underline">Забыли пароль?</Link>}
    </form>
  );
}
