import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { timesheet } from "@/server/services/ops/people";
import { endOfMonth, startOfMonth, todayMsk } from "@/lib/dates";
import { StaffNav } from "../nav";
import { TimesheetView } from "./timesheet-view";

export const metadata: Metadata = { title: "Табель" };

const valid = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined);

export default async function TimesheetPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const ctx = await requirePagePerm("staff.view");
  const sp = await searchParams;
  const from = valid(sp.from) ?? startOfMonth(todayMsk());
  const to = valid(sp.to) ?? endOfMonth(todayMsk());
  return (
    <>
      <StaffNav />
      <TimesheetView rows={(await timesheet(ctx, { from, to })) as never} period={{ from, to }} canPay={can(ctx, "staff.pay")} />
    </>
  );
}
