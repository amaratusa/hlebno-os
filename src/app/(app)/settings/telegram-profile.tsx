"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Pill, Section } from "@/components/kit/page";
import { api } from "@/lib/api-client";
import { formatDateTime } from "@/lib/dates";

export function TelegramProfile({ username, linked, linkedAt }: { username: string; linked: boolean; linkedAt: string | null }) {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(link: boolean) {
    setBusy(true);
    try {
      await api(link ? "POST" : "DELETE", "/me/telegram", link ? { code: code.trim() } : undefined);
      setCode("");
      toast.success(link ? "Telegram подключён" : "Уведомления отключены");
      router.refresh();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Ошибка Telegram"); }
    finally { setBusy(false); }
  }

  return (
    <div className="mt-4">
      <Section title="Telegram" padded description="Личные уведомления о закупках. Решения остаются в ХЛЕБНО ОС." actions={linked && <Pill tone="olive">Подключён</Pill>}>
        {linked ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">@{username}{linkedAt ? ` · с ${formatDateTime(linkedAt)}` : ""}</p>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => save(false)}>Отключить уведомления</Button>
          </div>
        ) : (
          <form className="grid max-w-md gap-3" onSubmit={(e) => { e.preventDefault(); void save(true); }}>
            <p className="text-sm text-muted-foreground">Откройте бота, отправьте <code>/link</code> и вставьте полученный код. Код действует 5 минут.</p>
            <a className="w-fit text-sm font-medium underline underline-offset-4" href={`https://t.me/${username}`} target="_blank" rel="noopener noreferrer">Открыть @{username}</a>
            <Label htmlFor="telegram-pair-code">Одноразовый код из Telegram</Label>
            <Input id="telegram-pair-code" type="password" maxLength={24} autoComplete="off" autoCapitalize="none" spellCheck={false} value={code} onChange={(e) => setCode(e.target.value.trim())} />
            <Button className="w-fit" size="sm" type="submit" disabled={busy || !/^[A-Za-z0-9_-]{24}$/.test(code)}>Подключить Telegram</Button>
          </form>
        )}
      </Section>
    </div>
  );
}
