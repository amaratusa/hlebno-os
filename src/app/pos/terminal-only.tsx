import Link from "next/link";
import { Monitor } from "lucide-react";

/** Касса недоступна в обычном кабинете рядового сотрудника — только на кассовом компьютере точки. */
export function PosTerminalOnly() {
  return (
    <div className="grid min-h-dvh place-items-center bg-background px-4">
      <div className="w-full max-w-sm rounded-2xl border bg-card p-6 text-center">
        <Monitor className="mx-auto mb-3 size-8 text-muted-foreground" />
        <h1 className="text-lg font-semibold">Касса работает только на кассовом компьютере</h1>
        <p className="mt-2 text-sm text-muted-foreground">Подойдите к кассе точки: нажмите своё имя на экране «Добро пожаловать» и введите PIN. PIN выдаёт управляющий.</p>
        <Link href="/" className="mt-5 inline-flex h-11 items-center rounded-xl bg-primary px-5 text-sm font-medium text-primary-foreground">На главную</Link>
      </div>
    </div>
  );
}
