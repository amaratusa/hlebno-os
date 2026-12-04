import { notFound } from "next/navigation";
import { deliveryEmulatorEnabled } from "@/server/demo";
import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { outletOptions } from "@/server/options";
import { DeliveryNav } from "../nav";
import { EmulatorView } from "./emulator-view";

export const metadata: Metadata = { title: "Эмулятор агрегаторов" };

export default async function EmulatorPage() {
  const ctx = await requirePagePerm("delivery.edit");
  if (!deliveryEmulatorEnabled()) notFound();
  return (
    <>
      <DeliveryNav zones pay={can(ctx, "earnings.manage") || true} emulator />
      <EmulatorView outlets={await outletOptions(ctx)} />
    </>
  );
}
