import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireServerCtx } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { currentOutletId } from "@/server/auth/outlet";
import { listAccounts, listFinanceCategories, listTransactions, defaultPeriod } from "@/server/services/finance";
import { listOutlets } from "@/server/services/org";
import { db } from "@/server/db";
import { TransactionsView } from "./transactions-view";

export const metadata: Metadata = { title: "Финансы" };

export default async function FinancePage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; status?: string; q?: string }> }) {
  const ctx = await requireServerCtx();
  if (!can(ctx, "finance.view") && !can(ctx, "finance.request")) redirect("/forbidden");
  const sp = await searchParams;
  const valid = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined);
  const { from, to } = defaultPeriod(valid(sp.from), valid(sp.to));
  const outletId = await currentOutletId();
  const [txs, accounts, categories, outlets, suppliers] = await Promise.all([
    listTransactions(ctx, { from, to: undefined, outletId: outletId ?? undefined }),
    listAccounts(ctx),
    listFinanceCategories(ctx),
    listOutlets(ctx),
    can(ctx, "suppliers.view") ? db.supplier.findMany({ where: { status: { not: "ARCHIVED" } }, select: { id: true, name: true }, orderBy: { name: "asc" } }) : Promise.resolve([]),
  ]);
  return (
    <TransactionsView
      txs={txs.filter((t) => t.date <= to || t.status !== "COMPLETED")}
      period={{ from, to }}
      initialStatus={sp.status}
      initialSearch={sp.q}
      accounts={accounts.filter((a) => !a.isArchived).map((a) => ({ value: a.id, label: a.name }))}
      incomeCats={categories.filter((c) => c.kind === "INCOME" && !c.isArchived).map((c) => ({ value: c.id, label: c.name }))}
      expenseCats={categories.filter((c) => c.kind === "EXPENSE" && !c.isArchived).map((c) => ({ value: c.id, label: c.name }))}
      outlets={outlets.map((o) => ({ value: o.id, label: o.name }))}
      suppliers={suppliers.map((s) => ({ value: s.id, label: s.name }))}
      perms={{ view: can(ctx, "finance.view"), edit: can(ctx, "finance.edit"), approve: can(ctx, "finance.approve"), export: can(ctx, "finance.export"), request: can(ctx, "finance.request"), approveOwn: ctx.user.role === "OWNER" || ctx.user.role === "CEO" }}
      me={ctx.user.id}
    />
  );
}
