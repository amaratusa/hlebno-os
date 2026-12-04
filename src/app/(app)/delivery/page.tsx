import { deliveryEmulatorEnabled } from "@/server/demo";
import type { Metadata } from "next";
import { requirePageAny } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { listDeliveries } from "@/server/services/ops/commerce";
import { getCabinet } from "@/server/services/ops/delivery-ops";
import { outletOptions, userOptions } from "@/server/options";
import { DeliveryNav } from "./nav";
import { DeliveriesView } from "./deliveries-view";
import { CourierCabinet } from "./courier-cabinet";

export const metadata: Metadata = { title: "Доставка" };

export default async function DeliveryPage() {
  const ctx = await requirePageAny("delivery.view", "delivery.own");
  const full = can(ctx, "delivery.edit");
  const ownOnly = !can(ctx, "delivery.view");
  const [rows, couriers, outlets, cabinet] = await Promise.all([
    listDeliveries(ctx),
    full ? userOptions(["COURIER", "OUTLET_MANAGER", "SELLER", "ADMIN", "CEO", "OWNER"]) : Promise.resolve([]),
    outletOptions(ctx),
    ownOnly ? getCabinet(ctx) : Promise.resolve(null),
  ]);
  return (
    <>
      <DeliveryNav zones={can(ctx, "delivery.view")} pay={can(ctx, "delivery.edit") || can(ctx, "earnings.manage")} emulator={full && deliveryEmulatorEnabled()} />
      {ownOnly ? <CourierCabinet outlets={outlets} initial={cabinet as never} /> : <DeliveriesView rows={rows as never} couriers={couriers} full={full} own={false} />}
    </>
  );
}
