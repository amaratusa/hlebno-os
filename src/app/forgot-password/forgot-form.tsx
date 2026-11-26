"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, ApiError } from "@/lib/api-client";

export function ForgotForm() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<null | { emailEnabled: boolean }>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      setSent(await api<{ emailEnabled: boolean }>("POST", "/auth/forgot", { email }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось отправить запрос");
    } finally {
      setBusy(false);
    }
  }

  if (sent)
    return (
      <div className="grid gap-3 rounded-xl border bg-card p-5 text-sm">
        <h1 className="text-lg font-semibold">Запрос принят</h1>
        {sent.emailEnabled ? (
          <p className="text-muted-foreground">Если такой адрес зарегистрирован, на него отправлено письмо со ссылкой. Ссылка действует 60 минут.</p>
        ) : (
          <p className="text-muted-foreground">Отправка почты в системе не настроена. Обратитесь к администратору — он сформирует ссылку для сброса пароля в разделе «Пользователи».</p>
        )}
        <Button asChild variant="outline"><Link href="/login">Вернуться ко входу</Link></Button>
      </div>
    );

  return (
    <form onSubmit={submit} className="grid gap-4 rounded-xl border bg-card p-5" noValidate>
      <h1 className="text-lg font-semibold">Восстановление пароля</h1>
      <p className="-mt-2 text-sm text-muted-foreground">Укажите email учётной записи — пришлём ссылку для установки нового пароля.</p>
      <div className="grid gap-1.5">
        <Label htmlFor="email">Email</Label>
        <Input id="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
      </div>
      {error && <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-destructive">{error}</p>}
      <Button type="submit" disabled={busy || !email}>{busy ? "Отправляем…" : "Отправить ссылку"}</Button>
      <Link href="/login" className="justify-self-center text-sm text-muted-foreground underline-offset-2 hover:underline">Вспомнили пароль? Войти</Link>
    </form>
  );
}
