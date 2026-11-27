import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireServerCtx } from "@/server/auth/server-ctx";
import { PosApp } from "./pos-app";
import { PosTerminalOnly } from "./terminal-only";

export const metadata: Metadata = { title: "Касса" };

export default async function PosPage() {
  const ctx = await requireServerCtx();
  if (!ctx.permissions.has("pos.use")) {
    // Продавец в обычном кабинете (например, с телефона): касса работает только на кассовом компьютере точки.
    if (ctx.posOnTerminal) return <PosTerminalOnly />;
    redirect(`/forbidden?need=${encodeURIComponent("pos.use")}`);
  }
  return <PosApp />;
}
