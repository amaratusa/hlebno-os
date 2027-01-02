import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requirePagePerm } from "@/server/auth/server-ctx";

export const metadata: Metadata = { title: "Аналитика" };

export default async function AnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePagePerm("analytics.view");
  const sp = await searchParams;
  const params = new URLSearchParams();
  let section: string | null = null;

  for (const [key, value] of Object.entries(sp)) {
    if (value === undefined) continue;
    const first = Array.isArray(value) ? value[0] : value;
    if (key === "tab") {
      if (first === "reviews") section = "reviews";
      continue;
    }
    if (Array.isArray(value)) {
      for (const item of value) params.append(key, item);
    } else {
      params.set(key, value);
    }
  }

  params.set("tab", "analytics");
  if (section && !params.has("section")) params.set("section", section);

  redirect(`/intelligence?${params.toString()}`);
}
