import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { listPurchaseOrders } from "@/server/services/ops/purchasing";
import { supplierOptions } from "@/server/options";
import { PurchasingNav } from "./nav";
import { OrdersList } from "./orders-list";

export const metadata: Metadata = { title: "Закупки" };

export default async function PurchasingPage() {
  const ctx = await requirePagePerm("purchasing.view");
  const [rows, suppliers] = await Promise.all([listPurchaseOrders(ctx), supplierOptions()]);
  return (
    <>
      <PurchasingNav />
      <OrdersList rows={rows as never} suppliers={suppliers} canEdit={can(ctx, "purchasing.edit")} />
    </>
  );
}
