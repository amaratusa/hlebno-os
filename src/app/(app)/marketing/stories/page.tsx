import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { getEveningDiscountConfig, listOpsSiteStories } from "@/server/services/site-p2";
import { MarketingNav } from "../nav";
import { StoriesView } from "./stories-view";

export const metadata: Metadata = { title: "Истории сайта и вечерняя скидка" };

export default async function SiteStoriesPage() {
  const ctx = await requirePagePerm("marketing.view");
  const [stories, eveningConfig] = await Promise.all([
    listOpsSiteStories(),
    getEveningDiscountConfig(),
  ]);
  return (
    <>
      <MarketingNav />
      <StoriesView
        initialStories={stories}
        initialEvening={eveningConfig}
        canEdit={can(ctx, "marketing.edit")}
      />
    </>
  );
}
