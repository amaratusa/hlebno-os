import type { Metadata } from "next";
import { requirePageAny } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { listDeliveries } from "@/server/services/ops/commerce";
import { userOptions } from "@/server/options";
import { DeliveryNav } from "./nav";
import { DeliveriesView } from "./deliveries-view";

export const metadata: Metadata = { title: "Доставка" };

export default async function DeliveryPage() {
  const ctx = await requirePageAny("delivery.view", "delivery.own");
  const full = can(ctx, "delivery.edit");
  const [rows, couriers] = await Promise.all([listDeliveries(ctx), full ? userOptions(["COURIER", "OUTLET_MANAGER", "SELLER", "ADMIN", "CEO", "OWNER"]) : Promise.resolve([])]);
  return (
    <>
      <DeliveryNav zones={can(ctx, "delivery.view")} />
      <DeliveriesView rows={rows as never} couriers={couriers} full={full} own={!can(ctx, "delivery.view")} />
    </>
  );
}
