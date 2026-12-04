"use client";
import { SubNav } from "@/components/kit/sub-nav";

export function EdoNav({ showSettings }: { showSettings: boolean }) {
  return <SubNav label="ЭДО" tabs={[{ href: "/edo", label: "Входящие", exact: true }, { href: "/edo/settings", label: "Настройки", hidden: !showSettings }]} />;
}
