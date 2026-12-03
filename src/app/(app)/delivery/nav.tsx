"use client";
import { SubNav } from "@/components/kit/sub-nav";
export function DeliveryNav({ zones, pay, emulator }: { zones?: boolean; pay?: boolean; emulator?: boolean }) {
  return (
    <SubNav
      label="Доставка"
      tabs={[
        { href: "/delivery", label: "Доставки", exact: true },
        { href: "/delivery/zones", label: "Зоны", hidden: !zones },
        { href: "/delivery/pay", label: "Оплата курьеров", hidden: !pay },
        { href: "/delivery/emulator", label: "Эмулятор агрегаторов", hidden: !emulator },
      ]}
    />
  );
}
