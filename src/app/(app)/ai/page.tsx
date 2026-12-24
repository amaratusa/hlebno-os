import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requirePagePerm } from "@/server/auth/server-ctx";

export const metadata: Metadata = { title: "AI-ассистент" };

export default async function AiPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePagePerm("ai.use");
  const sp = await searchParams;
  const params = new URLSearchParams();
  let targetTab = "assistant";

  for (const [key, value] of Object.entries(sp)) {
    if (value === undefined) continue;
    const first = Array.isArray(value) ? value[0] : value;
    if (key === "tab") {
      if (first === "signals" || first === "whatif") targetTab = "signals";
      continue;
    }
    if (Array.isArray(value)) {
      for (const item of value) params.append(key, item);
    } else {
      params.set(key, value);
    }
  }

  params.set("tab", targetTab);
  redirect(`/intelligence?${params.toString()}`);
}
