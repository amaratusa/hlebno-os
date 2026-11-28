import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { getDisplaySettings } from "@/server/services/pos-display-extras";
import { outletOptions } from "@/server/options";
import { DisplaySettingsView } from "./display-settings-view";

export const metadata: Metadata = { title: "Экран покупателя" };
export const dynamic = "force-dynamic";

export default async function DisplaySettingsPage() {
  const ctx = await requirePagePerm("settings.manage");
  const outlets = await outletOptions(ctx);
  const first = outlets[0] ? await getDisplaySettings(ctx, outlets[0].value) : null;
  return <DisplaySettingsView outlets={outlets} initial={first ? JSON.parse(JSON.stringify(first)) : null} />;
}
