import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import Link from "next/link";
import { getServerCtx } from "@/server/auth/server-ctx";
import { readTerminal } from "@/server/services/terminal";
import { TERMINAL_COOKIE } from "@/lib/pos/terminal";
import { demoLoginHint } from "@/server/demo";
import { loginDestination } from "@/lib/login-destination";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Вход" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await getServerCtx();
  const query = await searchParams;
  const managerLogin = query.manager === "1";
  const next = loginDestination(query.next);
  const terminal = await readTerminal((await cookies()).get(TERMINAL_COOKIE)?.value);
  // Кассир по PIN на кассе видит форму входа только как «Вход для руководителя» (руководитель входит поверх кассира).
  if (ctx && !ctx.twoFactorPending && !(ctx.viaPin && terminal && managerLogin)) redirect(ctx.viaPin ? "/pos" : next);
  // На кассе точки обычная форма входа — только для руководителя; кассиры входят с экрана «Добро пожаловать».
  if (terminal && !managerLogin && !ctx?.twoFactorPending) redirect("/terminal");
  const demo = demoLoginHint();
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
        {terminal && (
          <div className="mb-6 rounded-lg border bg-muted/50 p-3 text-sm">
            <div className="font-medium">Касса точки · {terminal.outletName}</div>
            <div className="mt-1 text-muted-foreground">Вход для руководителя: управляющий, владелец или администратор входят по email и паролю. После входа в меню кассы можно выключить режим кассы на этом браузере.</div>
            <Link href="/terminal" className="mt-2 inline-block font-medium underline underline-offset-2">← К выбору кассира</Link>
          </div>
        )}
        {demo && (
          <div className="mb-6 rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm">
            <div className="font-medium">Демо-версия с вымышленными данными</div>
            <div className="mt-1 text-muted-foreground">
              Гостевой вход: <span className="font-mono text-foreground">{demo.email}</span> · пароль{" "}
              <span className="font-mono text-foreground">{demo.password}</span>
            </div>
          </div>
        )}
        <LoginForm initialStep={ctx?.twoFactorSetupRequired ? "setup" : ctx?.twoFactorPending ? "2fa" : "password"} next={terminal ? "/pos" : next} />
        <p className="mt-8 text-xs text-muted-foreground">Доступ только для сотрудников. Учётные записи создаёт администратор.</p>
      </div>
    </div>
  );
}
