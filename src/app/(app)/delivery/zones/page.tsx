import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { listResource } from "@/server/services/resource";
import { deliveryZoneDef } from "@/server/services/ops/commerce";
import { DeliveryNav } from "../nav";
import { ZonesView } from "./zones-view";

export const metadata: Metadata = { title: "Зоны доставки" };

export default async function ZonesPage() {
  const ctx = await requirePagePerm("delivery.view");
  return (
    <>
      <DeliveryNav zones />
      <ZonesView rows={(await listResource(ctx, deliveryZoneDef)) as never} canEdit={can(ctx, "delivery.edit")} />
    </>
  );
}
