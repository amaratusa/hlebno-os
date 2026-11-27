import type { Metadata } from "next";
import { requirePageAny } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { posFinanceStatus } from "@/server/services/pos-finance";
import { PosRevenueView } from "./pos-revenue-view";

export const metadata: Metadata = { title: "Выручка кассы" };

export default async function PosRevenuePage() {
  const ctx = await requirePageAny("finance.view", "finance.edit", "settings.manage");
  const data = await posFinanceStatus(ctx);
  return <PosRevenueView data={data as never} canEdit={can(ctx, "finance.edit") || can(ctx, "settings.manage")} />;
}
