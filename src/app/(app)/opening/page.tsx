import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { listProjects } from "@/server/services/opening";
import { listLegalEntities, listOutlets } from "@/server/services/org";
import { ProjectsView } from "./projects-view";

export const metadata: Metadata = { title: "Открытие бизнеса" };

export default async function OpeningPage() {
  const ctx = await requirePagePerm("opening.view");
  const [projects, entities, outlets] = await Promise.all([listProjects(ctx), listLegalEntities(ctx), listOutlets(ctx)]);
  return <ProjectsView projects={projects} entities={entities.map((e) => ({ value: e.id, label: e.name }))} outlets={outlets.map((o) => ({ value: o.id, label: o.name }))} canEdit={can(ctx, "opening.edit")} />;
}
