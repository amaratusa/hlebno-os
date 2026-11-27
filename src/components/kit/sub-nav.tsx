"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

/** Вкладки раздела (как в «Финансах»). exact — активна только при точном совпадении пути. */
export function SubNav({ tabs, label }: { tabs: { href: string; label: string; exact?: boolean; hidden?: boolean }[]; label: string }) {
  const path = usePathname();
  return (
    <nav className="-mx-3 mb-5 flex min-w-0 flex-nowrap gap-1 overflow-x-auto no-scrollbar overscroll-x-contain border-b px-3 sm:-mx-6 sm:px-6" aria-label={label}>
      {tabs.filter((t) => !t.hidden).map((t) => {
        const active = t.exact ? path === t.href : path === t.href || path.startsWith(t.href + "/");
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
