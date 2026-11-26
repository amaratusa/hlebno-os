import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { listResource } from "@/server/services/resource";
import { shiftDef } from "@/server/services/ops/people";
import { employeeOptions, outletOptions } from "@/server/options";
import { addDays, parseDateOnly, todayMsk } from "@/lib/dates";
import { StaffNav } from "../nav";
import { ScheduleView } from "./schedule-view";

export const metadata: Metadata = { title: "График смен" };

function monday(d: string) {
  const wd = parseDateOnly(d).getUTCDay();
  return addDays(d, -((wd + 6) % 7));
}

export default async function SchedulePage({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  const ctx = await requirePagePerm("staff.view");
  const { week } = await searchParams;
  let from: string;
  try { from = monday(week ?? todayMsk()); } catch { from = monday(todayMsk()); }
  const to = addDays(from, 6);
  const [shifts, employees, outlets] = await Promise.all([listResource(ctx, shiftDef), employeeOptions(ctx), outletOptions(ctx)]);
  const week_ = (shifts as { date: string }[]).filter((s) => s.date >= from && s.date <= to);
  return (
    <>
      <StaffNav />
      <ScheduleView from={from} shifts={week_ as never} employees={employees} outlets={outlets} canEdit={can(ctx, "staff.edit")} />
    </>
  );
}
