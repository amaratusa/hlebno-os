"use client";
import { SubNav } from "@/components/kit/sub-nav";
export function StaffNav() {
  return <SubNav label="Сотрудники" tabs={[{ href: "/staff", label: "Сотрудники", exact: true }, { href: "/staff/schedule", label: "График смен" }, { href: "/staff/timesheet", label: "Табель" }]} />;
}
