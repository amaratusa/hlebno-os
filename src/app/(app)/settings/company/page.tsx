import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { listLegalEntities, listOutlets } from "@/server/services/org";
import { CompanyView } from "./company-view";

export const metadata: Metadata = { title: "Компания и точки" };

export default async function CompanyPage() {
  const ctx = await requirePagePerm("settings.manage");
  const [entities, outlets] = await Promise.all([listLegalEntities(ctx), listOutlets(ctx)]);
  return <CompanyView entities={entities} outlets={outlets} />;
}
