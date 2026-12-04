import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { canSyncEdo, edoOverview, listEdoDocuments } from "@/server/services/edo";
import { EdoNav } from "./nav";
import { EdoInbox } from "./inbox";

export const metadata: Metadata = { title: "ЭДО" };

export default async function EdoPage() {
  const ctx = await requirePagePerm("edo.view");
  const [rows, overview] = await Promise.all([listEdoDocuments(ctx), edoOverview(ctx)]);
  const manage = can(ctx, "integrations.manage");
  return (
    <>
      <EdoNav showSettings={manage} />
      <EdoInbox rows={rows as never} overview={overview} canManage={manage} canSync={canSyncEdo(ctx)} canEdit={can(ctx, "edo.edit")} />
    </>
  );
}
