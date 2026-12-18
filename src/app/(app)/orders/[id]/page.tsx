import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { getOrder } from "@/server/services/ops/commerce";
import { orNotFound } from "@/server/page-utils";
import { orderOpts } from "../opts";
import { OrderView } from "./order-view";

export const metadata: Metadata = { title: "Заказ" };

export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePagePerm("orders.view");
  const { id } = await params;
  const order = await orNotFound(getOrder(ctx, id));
  const edit = can(ctx, "orders.edit");
  const canPos = can(ctx, "pos.use");
  const opts = edit || canPos ? await orderOpts(ctx) : null;
  return <OrderView order={order as never} opts={opts} canEdit={edit} canPos={canPos} canDeliveryEdit={can(ctx, "delivery.edit")} />;
}
