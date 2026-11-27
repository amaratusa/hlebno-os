"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { normalizePairCode } from "@/lib/pos/display";

/** Форма кода: спрашивает у кассы короткий код и открывает публичную ссылку экрана. */
export function CodeGate() {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function go(e: React.FormEvent) {
    e.preventDefault();
    const c = normalizePairCode(code);
    if (c.length < 4) { setError("Введите код с экрана кассы"); return; }
    setBusy(true); setError(null);
    try {
      const res = await fetch(`/api/v1/pos/display/code?code=${encodeURIComponent(c)}`, { cache: "no-store" });
      const data = await res.json() as { token?: string; error?: { message?: string } };
      if (!res.ok || !data.token) { setError(data.error?.message ?? "Код не подходит"); return; }
      router.replace(`/pos/d/${data.token}`);
    } finally { setBusy(false); }
  }

  return (
    <div className="flex h-dvh flex-col items-center justify-center gap-6 p-6">
      <div className="text-center">
        <div className="text-4xl font-semibold tracking-tight">ХЛЕБНО</div>
        <div className="mt-2 text-muted-foreground">Введите код с кассы, чтобы открыть экран покупателя</div>
      </div>
      <form onSubmit={(e) => void go(e)} className="grid w-full max-w-xs gap-3">
        <Input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="например K7M 2PQ" className="h-14 rounded-xl text-center text-2xl tracking-[0.3em]" autoFocus autoCapitalize="characters" autoComplete="off" inputMode="text" />
        {error && <div className="text-center text-sm text-destructive">{error}</div>}
        <Button type="submit" className="h-12 rounded-xl text-base" disabled={busy}>Открыть экран</Button>
      </form>
    </div>
  );
}
