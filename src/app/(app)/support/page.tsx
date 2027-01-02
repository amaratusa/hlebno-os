import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getServerCtx } from "@/server/auth/server-ctx";
import { getSupportDashboard } from "@/server/ops/support";
import { SupportView } from "./support-view";

export const metadata: Metadata = { title: "Поддержка гостей" };

export default async function SupportPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; q?: string }>;
}) {
  const ctx = await getServerCtx();
  if (!ctx || ctx.twoFactorPending) redirect("/login");
  if (!ctx.permissions.has("orders.view") && !ctx.permissions.has("customers.view")) {
    redirect("/");
  }
  const sp = await searchParams;
  const initial = await getSupportDashboard(ctx, {
    status: sp.status,
    q: sp.q,
  });
  return <SupportView initial={initial} initialStatus={sp.status ?? "ALL"} initialQ={sp.q ?? ""} />;
}
