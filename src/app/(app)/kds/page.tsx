import type { Metadata } from "next";
import { requirePageAny } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { KdsView } from "./kds-view";

export const metadata: Metadata = { title: "Кухня (KDS)" };

export default async function KdsPage() {
  const ctx = await requirePageAny("orders.view", "production.view");
  return <KdsView canChangeStatus={can(ctx, "orders.edit") || can(ctx, "production.edit")} userName={ctx.user.name} />;
}
