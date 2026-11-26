"use client";
import { SubNav } from "@/components/kit/sub-nav";
export function WarehouseNav({ edit }: { edit?: boolean }) {
  return (
    <SubNav label="Склад" tabs={[
      { href: "/warehouse", label: "Остатки", exact: true },
      { href: "/warehouse/movements", label: "Движения" },
      { href: "/warehouse/stocktakes", label: "Инвентаризация" },
      { href: "/warehouse/items", label: "Номенклатура" },
      { href: "/warehouse/settings", label: "Склады", hidden: !edit },
    ]} />
  );
}
