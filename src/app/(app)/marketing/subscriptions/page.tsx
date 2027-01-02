import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { listOpsSiteSubscriptions } from "@/server/services/site-p2";
import { MarketingNav } from "../nav";
import { SubscriptionsView } from "./subscriptions-view";

export const metadata: Metadata = { title: "Подписки «Утренний хлеб»" };

export default async function SiteSubscriptionsPage() {
  await requirePagePerm("marketing.view");
  const rows = await listOpsSiteSubscriptions();
  return (
    <>
      <MarketingNav />
      <SubscriptionsView rows={rows} />
    </>
  );
}
