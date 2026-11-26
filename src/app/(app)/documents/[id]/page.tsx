import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { getResource } from "@/server/services/resource";
import { documentDef } from "@/server/services/ops/people";
import { attachmentsOf } from "@/server/services/attachments";
import { orNotFound } from "@/server/page-utils";
import { legalEntityOptions, supplierOptions } from "@/server/options";
import { DocumentCard } from "./document-card";

export const metadata: Metadata = { title: "Документ" };

export default async function DocumentPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePagePerm("documents.view");
  const { id } = await params;
  const doc = await orNotFound(getResource(ctx, documentDef, id));
  const [attachments, entities, suppliers] = await Promise.all([attachmentsOf("document", id), legalEntityOptions(ctx), supplierOptions()]);
  return <DocumentCard doc={doc as never} attachments={attachments} entities={entities} suppliers={suppliers} canEdit={can(ctx, "documents.edit")} />;
}
