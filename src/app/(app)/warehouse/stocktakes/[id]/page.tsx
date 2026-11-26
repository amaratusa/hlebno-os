import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { getStocktake } from "@/server/services/ops/stock";
import { orNotFound } from "@/server/page-utils";
import { StocktakeView } from "./stocktake-view";

export const metadata: Metadata = { title: "Инвентаризация" };

export default async function StocktakePage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePagePerm("warehouse.view");
  const { id } = await params;
  const st = await orNotFound(getStocktake(ctx, id));
  return <StocktakeView st={st as never} canEdit={can(ctx, "warehouse.edit")} />;
}
