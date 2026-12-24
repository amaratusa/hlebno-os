import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { getSmartBakePlan } from "@/server/ops/forecast";
import { ForecastView } from "./forecast-view";

export const metadata: Metadata = { title: "Умный план выпечки" };

export default async function ProductionForecastPage() {
  const ctx = await requirePagePerm("production.view");
  const initial = await getSmartBakePlan(ctx);
  return <ForecastView initial={initial} />;
}
