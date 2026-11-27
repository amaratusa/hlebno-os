import type { Metadata } from "next";
import { cookies } from "next/headers";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { listTerminals } from "@/server/services/terminal";
import { outletOptions } from "@/server/options";
import { isDemo } from "@/server/demo";
import { TERMINAL_COOKIE } from "@/lib/pos/terminal";
import { TerminalsView } from "./terminals-view";

export const metadata: Metadata = { title: "Кассы точек" };

export default async function TerminalsPage() {
  const ctx = await requirePagePerm("settings.manage");
  const [data, outlets] = await Promise.all([listTerminals(ctx, (await cookies()).get(TERMINAL_COOKIE)?.value ?? null), outletOptions(ctx)]);
  return <TerminalsView data={JSON.parse(JSON.stringify(data))} outlets={outlets} demo={isDemo()} />;
}
