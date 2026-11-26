import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { listSuppliers } from "@/server/services/suppliers";
import { SuppliersView } from "./suppliers-view";

export const metadata: Metadata = { title: "Поставщики" };

export default async function SuppliersPage() {
  const ctx = await requirePagePerm("suppliers.view");
  return <SuppliersView suppliers={await listSuppliers(ctx)} canEdit={can(ctx, "suppliers.edit")} />;
}
