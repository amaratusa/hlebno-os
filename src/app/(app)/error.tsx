"use client";

import { Button } from "@/components/ui/button";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="mx-auto max-w-md py-16 text-center">
      <h1 className="text-lg font-medium">Не удалось загрузить раздел</h1>
      <p className="mt-2 text-sm text-muted-foreground">Попробуйте ещё раз. Если ошибка повторяется — сообщите администратору{error.digest ? `, код ${error.digest}` : ""}.</p>
      <Button className="mt-4" size="sm" onClick={reset}>Повторить</Button>
    </div>
  );
}
