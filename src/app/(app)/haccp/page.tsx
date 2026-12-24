import type { Metadata } from "next";
import { requirePageAny } from "@/server/auth/server-ctx";
import { getHaccpDashboard } from "@/server/ops/haccp";
import { HaccpView } from "./haccp-view";

export const metadata: Metadata = { title: "ХАССП и чек-листы точки" };

export default async function HaccpPage() {
  const ctx = await requirePageAny("production.view", "warehouse.view", "orders.view");
  const initial = await getHaccpDashboard(ctx);
  return <HaccpView initial={initial} />;
}
