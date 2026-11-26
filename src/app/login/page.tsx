import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getServerCtx } from "@/server/auth/server-ctx";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Вход" };

export default async function LoginPage() {
  const ctx = await getServerCtx();
  if (ctx && !ctx.twoFactorPending) redirect("/");
  return (
    <div className="grid min-h-dvh place-items-center bg-background px-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex items-center gap-2.5">
          <span className="grid size-9 place-items-center rounded-lg bg-primary text-base font-bold text-primary-foreground">Х</span>
          <div>
            <div className="text-base font-semibold tracking-tight">ХЛЕБНО OS</div>
            <div className="text-xs text-muted-foreground">Система управления сетью пекарен</div>
          </div>
        </div>
        <LoginForm initialStep={ctx?.twoFactorPending ? "2fa" : "password"} />
        <p className="mt-8 text-xs text-muted-foreground">Доступ только для сотрудников. Учётные записи создаёт администратор.</p>
      </div>
    </div>
  );
}
