import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { currentOutletId } from "@/server/auth/outlet";
import { paymentsReconciliation } from "@/server/services/payment-reports";
import { SalesNav } from "../nav";
import { salesPeriod } from "../period";
import { PaymentsReportView } from "./payments-report-view";

export const metadata: Metadata = { title: "Платежи: сверка" };

export default async function PaymentsReportPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const ctx = await requirePagePerm("sales.view");
  const sp = await searchParams;
  const p = salesPeriod({ from: sp.from, to: sp.to });
  const outletId = (await currentOutletId()) ?? undefined;
  const data = await paymentsReconciliation(ctx, { ...p, outletId });
  return (
    <>
      <SalesNav />
      <PaymentsReportView data={JSON.parse(JSON.stringify(data))} outletScoped={!!outletId} />
    </>
  );
}
