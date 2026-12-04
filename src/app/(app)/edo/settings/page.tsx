import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { getEdoSettings } from "@/server/services/edo";
import { EdoNav } from "../nav";
import { EdoSettingsView } from "./settings-view";

export const metadata: Metadata = { title: "ЭДО — настройки" };

export default async function EdoSettingsPage() {
  const ctx = await requirePagePerm("integrations.manage");
  const settings = await getEdoSettings(ctx);
  return (
    <>
      <EdoNav showSettings />
      <EdoSettingsView settings={settings as never} />
    </>
  );
}
