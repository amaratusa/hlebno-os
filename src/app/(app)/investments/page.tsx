import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { overview } from "@/server/services/investments";
import { listLegalEntities } from "@/server/services/org";
import { InvestmentsView } from "./investments-view";

export const metadata: Metadata = { title: "Инвестиции и собственники" };

export default async function InvestmentsPage() {
  const ctx = await requirePagePerm("investments.view");
  const [data, entities] = await Promise.all([overview(ctx), listLegalEntities(ctx)]);
  return <InvestmentsView data={data} entities={entities.map((e) => ({ value: e.id, label: e.name }))} canEdit={can(ctx, "investments.edit")} />;
}
