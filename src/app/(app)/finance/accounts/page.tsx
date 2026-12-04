import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { listAccounts } from "@/server/services/finance";
import { listLegalEntities, listOutlets } from "@/server/services/org";
import { AccountsView } from "./accounts-view";

export const metadata: Metadata = { title: "Счета" };

export default async function AccountsPage() {
  const ctx = await requirePagePerm("finance.view");
  const [accounts, entities, outlets] = await Promise.all([listAccounts(ctx), listLegalEntities(ctx), listOutlets(ctx)]);
  return (
    <AccountsView
      accounts={accounts}
      entities={entities.map((e) => ({ value: e.id, label: e.name }))}
      outlets={outlets.map((o) => ({ value: o.id, label: o.name }))}
      canManage={can(ctx, "finance.accounts.manage")}
    />
  );
}
