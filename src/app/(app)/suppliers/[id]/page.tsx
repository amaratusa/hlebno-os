import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { getSupplier } from "@/server/services/suppliers";
import { orNotFound } from "@/server/page-utils";
import { SupplierView } from "./supplier-view";

export const metadata: Metadata = { title: "Поставщик" };

export default async function SupplierPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePagePerm("suppliers.view");
  const { id } = await params;
  const data = await orNotFound(getSupplier(ctx, id));
  return <SupplierView data={data} canEdit={can(ctx, "suppliers.edit")} />;
}
