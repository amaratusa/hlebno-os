import { deliveryEmulatorEnabled } from "@/server/demo";
import type { Metadata } from "next";
import { requirePageAny } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { outletOptions } from "@/server/options";
import { DeliveryNav } from "../nav";
import { PaySettingsView } from "./pay-view";

export const metadata: Metadata = { title: "Оплата курьеров" };

export default async function DeliveryPayPage() {
  const ctx = await requirePageAny("delivery.edit", "earnings.manage");
  return (
    <>
      <DeliveryNav zones pay emulator={can(ctx, "delivery.edit") && deliveryEmulatorEnabled()} />
      <PaySettingsView outlets={await outletOptions(ctx)} canEdit />
    </>
  );
}
