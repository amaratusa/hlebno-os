import type { Metadata } from "next";
import { requireServerCtx } from "@/server/auth/server-ctx";
import { getOwnerAlertsDashboard } from "@/server/ops/owner-alerts";
import { AlertsView } from "./alerts-view";

export const metadata: Metadata = { title: "Telegram-алерты владельцу" };

export default async function SettingsAlertsPage() {
  const ctx = await requireServerCtx();
  const initial = await getOwnerAlertsDashboard(ctx);
  return <AlertsView initial={initial} />;
}
