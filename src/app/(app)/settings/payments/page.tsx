import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { getPaymentSettings } from "@/server/services/payments";
import { outletOptions } from "@/server/options";
import { isDemo } from "@/server/demo";
import { PaymentsView } from "./payments-view";

export const metadata: Metadata = { title: "Платежи: карта и СБП" };

export default async function PaymentsSettingsPage() {
  const ctx = await requirePagePerm("integrations.manage");
  const outlets = await outletOptions(ctx);
  const first = outlets[0] ? await getPaymentSettings(ctx, outlets[0].value) : null;
  return <PaymentsView outlets={outlets} initial={first ? JSON.parse(JSON.stringify(first)) : null} demo={isDemo()} />;
}
