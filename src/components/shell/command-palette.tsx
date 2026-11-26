"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { ModuleIcon } from "@/components/kit/icon";
import type { NavModule } from "@/lib/nav";
import { api } from "@/lib/api-client";

interface Result { type: string; id: string; title: string; subtitle?: string; href: string }

export function CommandPalette({ open, onOpenChange, modules }: { open: boolean; onOpenChange: (o: boolean) => void; modules: NavModule[] }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Result[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (q.trim().length < 2) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const r = await api<Result[]>("GET", `/search?q=${encodeURIComponent(q)}`);
        if (!cancelled) setResults(r);
      } catch {
        if (!cancelled) setResults([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [q]);

  const go = (href: string) => {
    onOpenChange(false);
    setQ("");
    router.push(href);
  };

  const searching = q.trim().length >= 2;
  const groups = (searching ? results : []).reduce<Record<string, Result[]>>((acc, r) => {
    (acc[r.type] ??= []).push(r);
    return acc;
  }, {});

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title="Поиск" description="Поиск по разделам и данным">
      <Command shouldFilter={!searching}>
      <CommandInput placeholder="Проект, позиция сметы, поставщик, операция…" value={q} onValueChange={setQ} />
      <CommandList>
        <CommandEmpty>{loading ? "Ищем…" : "Ничего не найдено"}</CommandEmpty>
        {Object.entries(groups).map(([type, items]) => (
          <CommandGroup key={type} heading={type}>
            {items.map((r) => (
              <CommandItem key={r.type + r.id} value={`${r.type} ${r.title} ${r.subtitle ?? ""} ${r.id}`} onSelect={() => go(r.href)}>
                <span className="truncate">{r.title}</span>
                {r.subtitle && <span className="ml-auto truncate text-xs text-muted-foreground">{r.subtitle}</span>}
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
        <CommandGroup heading="Разделы">
          {modules.filter((m) => !searching || m.title.toLowerCase().includes(q.trim().toLowerCase())).map((m) => (
            <CommandItem key={m.slug} value={`раздел ${m.title}`} onSelect={() => go(m.href)}>
              <ModuleIcon name={m.icon} className="size-4" />
              {m.title}
              {m.status === "planned" && <span className="ml-auto text-xs text-muted-foreground">запланировано</span>}
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
      </Command>
    </CommandDialog>
  );
}
