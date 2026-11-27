import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { teamEarnings } from "@/server/services/earnings";
import { MotivationView } from "./motivation-view";

export const metadata: Metadata = { title: "Мотивация команды" };
export const dynamic = "force-dynamic";

export default async function MotivationPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const ctx = await requirePagePerm("earnings.manage");
  const { month } = await searchParams;
  const data = await teamEarnings(ctx, month ?? null);
  return <MotivationView data={JSON.parse(JSON.stringify(data))} canPayroll={can(ctx, "staff.pay") || can(ctx, "finance.edit")} me={ctx.user.id} />;
}
