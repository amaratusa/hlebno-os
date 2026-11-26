"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, ApiError } from "@/lib/api-client";

export function ResetForm({ token }: { token: string }) {
  const [pwd, setPwd] = useState("");
  const [pwd2, setPwd2] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  if (!token)
    return (
      <div className="grid gap-3 rounded-xl border bg-card p-5 text-sm">
        <h1 className="text-lg font-semibold">Ссылка недействительна</h1>
        <p className="text-muted-foreground">В ссылке нет кода сброса. Запросите новую ссылку.</p>
        <Button asChild><Link href="/forgot-password">Запросить ссылку</Link></Button>
      </div>
    );

  if (done)
    return (
      <div className="grid gap-3 rounded-xl border bg-card p-5 text-sm">
        <h1 className="text-lg font-semibold">Пароль изменён</h1>
        <p className="text-muted-foreground">Войдите с новым паролем.</p>
        <Button asChild><Link href="/login">Войти</Link></Button>
      </div>
    );

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (pwd.length < 10) return setError("Пароль — не короче 10 символов");
    if (pwd !== pwd2) return setError("Пароли не совпадают");
    setBusy(true);
    try {
      await api("POST", "/auth/reset", { token, newPassword: pwd });
      setDone(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось изменить пароль");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-4 rounded-xl border bg-card p-5" noValidate>
      <h1 className="text-lg font-semibold">Новый пароль</h1>
      <div className="grid gap-1.5">
        <Label htmlFor="p1">Новый пароль</Label>
        <Input id="p1" type="password" autoComplete="new-password" value={pwd} onChange={(e) => setPwd(e.target.value)} autoFocus />
        <p className="text-xs text-muted-foreground">Не короче 10 символов.</p>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="p2">Повторите пароль</Label>
        <Input id="p2" type="password" autoComplete="new-password" value={pwd2} onChange={(e) => setPwd2(e.target.value)} />
      </div>
      {error && <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-destructive">{error}</p>}
      <Button type="submit" disabled={busy}>{busy ? "Сохраняем…" : "Сохранить пароль"}</Button>
    </form>
  );
}
