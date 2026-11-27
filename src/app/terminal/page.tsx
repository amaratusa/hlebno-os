import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getServerCtx } from "@/server/auth/server-ctx";
import { canManageTerminal, terminalState } from "@/server/services/terminal";
import { demoLoginHint } from "@/server/demo";
import { TERMINAL_COOKIE } from "@/lib/pos/terminal";
import { TerminalWelcome } from "./welcome";

export const metadata: Metadata = { title: "Касса точки" };
export const dynamic = "force-dynamic";

/** Стартовый экран кассового компьютера точки: «Добро пожаловать», выбор кассира и PIN. */
export default async function TerminalPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const state = await terminalState((await cookies()).get(TERMINAL_COOKIE)?.value);
  const ctx = await getServerCtx();
  // Кассир уже вошёл на этой кассе — сразу в кассу (там блокировка по простою).
  if (state.terminal && ctx && !ctx.twoFactorPending && ctx.terminal?.id === state.terminal.id && ctx.viaPin) redirect("/pos");
  const sp = await searchParams;
  const closed = typeof sp.closed === "string" ? { number: Number(sp.closed) || null, netKop: typeof sp.net === "string" ? Number(sp.net) || 0 : null } : null;
  const manager = !!state.terminal && canManageTerminal(ctx) && ctx.terminal?.id === state.terminal.id;
  return (
    <TerminalWelcome
      state={state} closed={closed}
      signedInAs={ctx && !ctx.twoFactorPending ? ctx.user.name : null}
      managerSignedIn={manager}
      demoManagerEmail={demoLoginHint()?.email ?? null}
    />
  );
}
