"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "/finance", label: "Операции" },
  { href: "/finance/reports", label: "P&L и Cash Flow" },
  { href: "/finance/calendar", label: "Платёжный календарь" },
  { href: "/finance/budget", label: "Бюджет" },
  { href: "/finance/balance", label: "Баланс" },
  { href: "/finance/bank", label: "Банк (Сбербанк)" },
  { href: "/finance/accounts", label: "Счета" },
  { href: "/finance/pos-revenue", label: "Выручка кассы" },
  { href: "/finance/import", label: "Импорт выписки" },
  { href: "/finance/categories", label: "Статьи" },
];

export function FinanceNav() {
  const path = usePathname();
  return (
    <nav className="-mx-3 mb-5 flex min-w-0 flex-nowrap gap-1 overflow-x-auto no-scrollbar overscroll-x-contain border-b px-3 sm:-mx-6 sm:px-6" aria-label="Разделы финансов">
      {TABS.map((t) => {
        const active = t.href === "/finance" ? path === "/finance" : path.startsWith(t.href);
        return (
          <Link key={t.href} href={t.href} aria-current={active ? "page" : undefined}
            className={cn("-mb-px border-b-2 px-2.5 py-2 text-sm shrink-0 whitespace-nowrap transition-colors", active ? "border-olive font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
