import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { listOrders } from "@/server/services/ops/commerce";
import { OrdersView } from "./orders-view";

export const metadata: Metadata = { title: "Заказы" };

export default async function OrdersPage() {
  const ctx = await requirePagePerm("orders.view");
  return <OrdersView rows={(await listOrders(ctx)) as never} canEdit={can(ctx, "orders.edit")} />;
}
