import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { networkAnalytics } from "@/server/services/ops/analytics";
import { AnalyticsView } from "./analytics-view";

export const metadata: Metadata = { title: "Аналитика" };

export default async function AnalyticsPage() {
  const ctx = await requirePagePerm("analytics.view");
  return <AnalyticsView data={(await networkAnalytics(ctx)) as never} />;
}
