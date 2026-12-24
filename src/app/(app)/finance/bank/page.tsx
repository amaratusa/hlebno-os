import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { getBankDashboard } from "@/server/ops/bank";
import { BankView } from "./bank-view";

export const metadata: Metadata = { title: "Банк (СберБизнес API) и выгрузка бухгалтеру" };

export default async function FinanceBankPage() {
  const ctx = await requirePagePerm("finance.view");
  const initial = await getBankDashboard(ctx);
  return <BankView initial={initial} />;
}
