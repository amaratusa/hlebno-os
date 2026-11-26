"use client";
import { SubNav } from "@/components/kit/sub-nav";
export function PurchasingNav() {
  return <SubNav label="Закупки" tabs={[{ href: "/purchasing", label: "Заявки", exact: true }, { href: "/purchasing/recommendations", label: "Рекомендации" }]} />;
}
