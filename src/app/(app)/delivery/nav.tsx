"use client";
import { SubNav } from "@/components/kit/sub-nav";
export function DeliveryNav({ zones }: { zones: boolean }) {
  return <SubNav label="Доставка" tabs={[{ href: "/delivery", label: "Доставки", exact: true }, { href: "/delivery/zones", label: "Зоны", hidden: !zones }]} />;
}
