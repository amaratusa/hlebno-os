import { deliveryEmulatorEnabled } from "@/server/demo";
import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { listResource } from "@/server/services/resource";
import { deliveryZoneDef } from "@/server/services/ops/commerce";
import { outletOptions } from "@/server/options";
import { DeliveryNav } from "../nav";
import { ZonesView } from "./zones-view";

export const metadata: Metadata = { title: "Зоны доставки" };

export default async function ZonesPage() {
  const ctx = await requirePagePerm("delivery.view");
  const [rows, outlets] = await Promise.all([listResource(ctx, deliveryZoneDef), outletOptions(ctx)]);
  return (
    <>
      <DeliveryNav zones pay={can(ctx, "delivery.edit") || can(ctx, "earnings.manage")} emulator={can(ctx, "delivery.edit") && deliveryEmulatorEnabled()} />
      <ZonesView rows={rows as never} canEdit={can(ctx, "delivery.edit")} outlets={outlets} />
    </>
  );
}
