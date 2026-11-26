import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { listAccounts } from "@/server/services/finance";
import { ImportView } from "./import-view";

export const metadata: Metadata = { title: "Импорт выписки" };

export default async function ImportPage() {
  const ctx = await requirePagePerm("finance.import");
  const accounts = (await listAccounts(ctx)).filter((a) => !a.isArchived);
  return <ImportView accounts={accounts.map((a) => ({ value: a.id, label: a.name }))} />;
}
