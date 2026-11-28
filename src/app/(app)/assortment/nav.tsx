"use client";
import { SubNav } from "@/components/kit/sub-nav";
export function AssortmentNav() {
  return <SubNav label="Ассортимент" tabs={[{ href: "/assortment", label: "Товары", exact: true }, { href: "/assortment/categories", label: "Категории" }, { href: "/assortment/modifiers", label: "Модификаторы" }]} />;
}
