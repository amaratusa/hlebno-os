"use client";
import { SubNav } from "@/components/kit/sub-nav";
export function WarehouseNav({ edit, writeoffOnly }: { edit?: boolean; writeoffOnly?: boolean }) {
  if (writeoffOnly) {
    return <SubNav label="Склад" tabs={[{ href: "/warehouse/write-offs", label: "Списания" }]} />;
  }
  return (
    <SubNav label="Склад" tabs={[
      { href: "/warehouse", label: "Остатки", exact: true },
      { href: "/warehouse/movements", label: "Движения" },
      { href: "/warehouse/stocktakes", label: "Инвентаризация" },
      { href: "/warehouse/write-offs", label: "Списания" },
      { href: "/warehouse/items", label: "Номенклатура" },
      { href: "/warehouse/settings", label: "Склады", hidden: !edit },
    ]} />
  );
}
