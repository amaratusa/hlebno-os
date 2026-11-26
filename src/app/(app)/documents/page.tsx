import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { listResource } from "@/server/services/resource";
import { documentDef } from "@/server/services/ops/people";
import { legalEntityOptions, supplierOptions } from "@/server/options";
import { DocumentsView } from "./documents-view";

export const metadata: Metadata = { title: "Документы" };

export default async function DocumentsPage() {
  const ctx = await requirePagePerm("documents.view");
  const [rows, entities, suppliers] = await Promise.all([listResource(ctx, documentDef), legalEntityOptions(ctx), supplierOptions()]);
  return <DocumentsView rows={rows as never} entities={entities} suppliers={suppliers} canEdit={can(ctx, "documents.edit")} />;
}
