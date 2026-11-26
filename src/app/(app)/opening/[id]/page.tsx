import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { getProject, listCategories } from "@/server/services/opening";
import { listLegalEntities, listOutlets } from "@/server/services/org";
import { listAssignees } from "@/server/services/users";
import { listAccounts } from "@/server/services/finance";
import { db } from "@/server/db";
import { orNotFound } from "@/server/page-utils";
import { ProjectView } from "./project-view";

export const metadata: Metadata = { title: "Проект открытия" };

export default async function ProjectPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string; item?: string }> }) {
  const ctx = await requirePagePerm("opening.view");
  const { id } = await params;
  const sp = await searchParams;
  const [data, categories, entities, outlets, users, suppliers, accounts] = await Promise.all([
    orNotFound(getProject(ctx, id)),
    listCategories(ctx),
    listLegalEntities(ctx),
    listOutlets(ctx),
    listAssignees(ctx),
    db.supplier.findMany({ where: { status: { not: "ARCHIVED" } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    can(ctx, "finance.edit") ? listAccounts(ctx) : Promise.resolve([]),
  ]);
  return (
    <ProjectView
      data={data}
      initialTab={sp.tab ?? "budget"}
      highlightItem={sp.item ?? null}
      categories={categories.map((c) => ({ value: c.id, label: c.name }))}
      entities={entities.map((e) => ({ value: e.id, label: e.name }))}
      outlets={outlets.map((o) => ({ value: o.id, label: o.name }))}
      users={users.map((u) => ({ value: u.id, label: u.name }))}
      suppliers={suppliers.map((s) => ({ value: s.id, label: s.name }))}
      accounts={accounts.filter((a) => !a.isArchived && a.legalEntityId === data.project.legalEntityId).map((a) => ({ value: a.id, label: a.name }))}
      perms={{ edit: can(ctx, "opening.edit"), confirm: can(ctx, "opening.payments.confirm"), finance: can(ctx, "finance.edit") }}
    />
  );
}
