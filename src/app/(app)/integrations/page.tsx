import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { integrationLogs, integrationsStatus } from "@/server/integrations";
import { serialize } from "@/server/services/common";
import { accountOptions } from "@/server/options";
import { getAtolSettings } from "@/server/services/pos";
import { IntegrationsView } from "./integrations-view";

export const metadata: Metadata = { title: "Интеграции" };

export default async function IntegrationsPage() {
  const ctx = await requirePagePerm("integrations.manage");
  const [items, logs, accounts, atol] = await Promise.all([integrationsStatus(ctx), integrationLogs(ctx), accountOptions(ctx), getAtolSettings(ctx)]);
  return <IntegrationsView items={serialize(items) as never} logs={serialize(logs) as never} accounts={accounts} atol={atol} />;
}
