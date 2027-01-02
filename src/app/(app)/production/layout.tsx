import { SubNav } from "@/components/kit/sub-nav";

const TABS = [
  { href: "/production", label: "План производства", exact: true },
  { href: "/production/forecast", label: "Умный план выпечки" },
];

export default function ProductionLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SubNav tabs={TABS} label="Разделы производства" />
      {children}
    </>
  );
}
