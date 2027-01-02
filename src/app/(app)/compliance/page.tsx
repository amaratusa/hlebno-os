import type { Metadata } from "next";
import { requirePageAny } from "@/server/auth/server-ctx";
import { getComplianceDashboard } from "@/server/ops/compliance";
import { ComplianceView } from "./compliance-view";

export const metadata: Metadata = { title: "Маркировка и ВСД (Меркурий / Честный ЗНАК)" };

export default async function CompliancePage() {
  const ctx = await requirePageAny("warehouse.view", "purchasing.view", "edo.view");
  const initial = await getComplianceDashboard(ctx);
  return <ComplianceView initial={initial} />;
}
