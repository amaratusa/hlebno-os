"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

export function SettingsNav({ users, company, payments }: { users: boolean; company: boolean; payments: boolean }) {
  const path = usePathname();
  const tabs = [
    { href: "/settings", label: "Профиль и безопасность", show: true },
    { href: "/settings/users", label: "Пользователи и роли", show: users },
    { href: "/settings/company", label: "Компания и точки", show: company },
    { href: "/settings/terminals", label: "Кассы точек", show: company },
    { href: "/settings/display", label: "Экран покупателя", show: company },
    { href: "/settings/payments", label: "Платежи: карта и СБП", show: payments },
    { href: "/settings/alerts", label: "Алерты владельцу", show: true },
    { href: "/settings/system", label: "Система", show: company },
  ].filter((t) => t.show);
  return (
    <nav className="-mx-3 mb-5 flex min-w-0 flex-nowrap gap-1 overflow-x-auto no-scrollbar overscroll-x-contain border-b px-3 sm:-mx-6 sm:px-6" aria-label="Разделы настроек">
      {tabs.map((t) => {
        const active = t.href === "/settings" ? path === "/settings" : path.startsWith(t.href);
        return (
          <Link key={t.href} href={t.href} aria-current={active ? "page" : undefined}
            className={cn("-mb-px border-b-2 px-2.5 py-2 text-sm shrink-0 whitespace-nowrap", active ? "border-olive font-medium" : "border-transparent text-muted-foreground hover:text-foreground")}>
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
