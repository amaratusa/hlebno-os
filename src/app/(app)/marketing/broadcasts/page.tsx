export const dynamic = "force-dynamic";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireServerCtx } from "@/server/auth/server-ctx";
import { getBroadcastsDashboard } from "@/server/ops/telegram-broadcasts";
import { BroadcastsView } from "./broadcasts-view";

export const metadata: Metadata = { title: "Рассылки в Telegram" };

export default async function MarketingBroadcastsPage() {
  const ctx = await requireServerCtx();
  if (!ctx.permissions.has("marketing.view")) {
    redirect("/");
  }
  const initial = await getBroadcastsDashboard(ctx);
  return <BroadcastsView initial={initial} canEdit={ctx.permissions.has("marketing.edit")} />;
}
