import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
      <div className="text-5xl font-semibold tracking-tight text-muted-foreground/50">404</div>
      <h1 className="text-lg font-medium">Страница не найдена</h1>
      <p className="max-w-sm text-sm text-muted-foreground">Возможно, запись удалена или у ссылки опечатка.</p>
      <Button asChild size="sm"><Link href="/">На главную</Link></Button>
    </main>
  );
}
