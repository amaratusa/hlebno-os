import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { listResource } from "@/server/services/resource";
import { employeeDef } from "@/server/services/ops/people";
import { legalEntityOptions, outletOptions, userOptions } from "@/server/options";
import { StaffNav } from "./nav";
import { EmployeesView } from "./employees-view";

export const metadata: Metadata = { title: "Сотрудники" };

export default async function StaffPage() {
  const ctx = await requirePagePerm("staff.view");
  const [rows, entities, outlets, users] = await Promise.all([listResource(ctx, employeeDef), legalEntityOptions(ctx), outletOptions(ctx), userOptions()]);
  return (
    <>
      <StaffNav />
      <EmployeesView rows={rows as never} entities={entities} outlets={outlets} users={users} canEdit={can(ctx, "staff.edit")} canPay={can(ctx, "staff.pay")} />
    </>
  );
}
