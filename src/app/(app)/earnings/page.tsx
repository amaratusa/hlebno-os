import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireServerCtx } from "@/server/auth/server-ctx";
import { myEarnings } from "@/server/services/earnings";
import { EarningsView } from "./earnings-view";

export const metadata: Metadata = { title: "Мой заработок" };
export const dynamic = "force-dynamic";

export default async function EarningsPage() {
  const ctx = await requireServerCtx();
  if (!ctx.permissions.has("earnings.own")) redirect(ctx.permissions.has("earnings.manage") ? "/motivation" : "/forbidden?need=earnings.own");
  const data = await myEarnings(ctx);
  return <EarningsView data={JSON.parse(JSON.stringify(data))} />;
}
