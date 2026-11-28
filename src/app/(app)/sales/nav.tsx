"use client";
import { SubNav } from "@/components/kit/sub-nav";
export function SalesNav() {
  return <SubNav label="Продажи" tabs={[{ href: "/sales", label: "Аналитика", exact: true }, { href: "/sales/receipts", label: "Чеки" }, { href: "/sales/payments", label: "Платежи" }]} />;
}
