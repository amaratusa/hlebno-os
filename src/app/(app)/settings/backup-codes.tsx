"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Copy, KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, ApiError } from "@/lib/api-client";

/** Резервные коды 2FA: каждый одноразовый, показываются только один раз после генерации. */
export function BackupCodes() {
  const [left, setLeft] = useState<number | null>(null);
  const [password, setPassword] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    api<{ left: number }>("GET", "/auth/2fa/backup-codes").then((r) => setLeft(r.left)).catch(() => setLeft(null));
  }, []);

  async function generate(e: React.FormEvent) {
    e.preventDefault();
    try {
      const r = await api<{ codes: string[] }>("POST", "/auth/2fa/backup-codes", { password });
      setCodes(r.codes);
      setLeft(r.codes.length);
      setPassword("");
      setOpen(false);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Не удалось создать коды");
    }
  }

  return (
    <div className="mt-4 space-y-3 border-t pt-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-1.5 font-medium"><KeyRound className="size-4" /> Резервные коды</div>
          <p className="text-muted-foreground">{left === null ? "…" : left > 0 ? `Осталось неиспользованных: ${left}` : "Коды не созданы — без них при потере телефона войти сможет только администратор."}</p>
        </div>
        {!open && !codes && <Button size="sm" variant="outline" onClick={() => setOpen(true)}>{left ? "Создать новые" : "Создать коды"}</Button>}
      </div>
      {open && (
        <form onSubmit={generate} className="flex flex-wrap gap-2">
          <Input type="password" placeholder="Текущий пароль" aria-label="Текущий пароль" value={password} onChange={(e) => setPassword(e.target.value)} className="max-w-56" autoFocus />
          <Button type="submit" size="sm" disabled={!password}>Создать</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>Отмена</Button>
          {!!left && <p className="w-full text-xs text-muted-foreground">Старые коды перестанут действовать.</p>}
        </form>
      )}
      {codes && (
        <div className="rounded-lg border border-warning/40 bg-warning/5 p-3">
          <p className="mb-2 text-xs">Сохраните коды в надёжном месте — повторно они показаны не будут. Каждый код действует один раз.</p>
          <div className="grid grid-cols-2 gap-1 font-mono text-sm sm:grid-cols-5">{codes.map((c) => <span key={c} className="select-all">{c}</span>)}</div>
          <div className="mt-2 flex gap-2">
            <Button size="sm" variant="outline" onClick={() => { navigator.clipboard?.writeText(codes.join("\n")); toast.success("Скопировано"); }}><Copy /> Копировать</Button>
            <Button size="sm" variant="ghost" onClick={() => setCodes(null)}>Я сохранил коды</Button>
          </div>
        </div>
      )}
    </div>
  );
}
