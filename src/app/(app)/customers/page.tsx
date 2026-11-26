import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { listResource } from "@/server/services/resource";
import { customerDef } from "@/server/services/ops/commerce";
import { CustomersView } from "./customers-view";

export const metadata: Metadata = { title: "Клиенты" };

export default async function CustomersPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const ctx = await requirePagePerm("customers.view");
  const { q } = await searchParams;
  return <CustomersView rows={(await listResource(ctx, customerDef)) as never} canEdit={can(ctx, "customers.edit")} canOrder={can(ctx, "orders.edit")} q={q ?? ""} />;
}
