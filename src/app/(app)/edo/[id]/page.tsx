import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { getEdoDocument } from "@/server/services/edo";
import { orNotFound } from "@/server/page-utils";
import { EdoDocView } from "./doc-view";

export const metadata: Metadata = { title: "УПД" };

export default async function EdoDocPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePagePerm("edo.view");
  const { id } = await params;
  const data = await orNotFound(getEdoDocument(ctx, id));
  return <EdoDocView data={data as never} />;
}
