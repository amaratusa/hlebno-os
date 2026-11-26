"use client";

import { useMemo, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronsUpDown, MoreHorizontal, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export interface Column<T> {
  key: string;
  header: string;
  cell: (row: T) => ReactNode;
  sort?: (row: T) => string | number | null;
  align?: "left" | "right";
  className?: string;
  /** Скрывать на узких экранах. */
  hideSm?: boolean;
}

export interface RowAction<T> {
  label: string;
  onSelect: (row: T) => void;
  destructive?: boolean;
  hidden?: (row: T) => boolean;
  separatorBefore?: boolean;
}

export interface Filter<T> {
  key: string;
  label: string;
  options: { value: string; label: string }[];
  get: (row: T) => string | null | undefined;
  /** Своё сравнение (например, групповое значение «открытые»). */
  match?: (row: T, value: string) => boolean;
}

export function DataTable<T extends { id: string }>({
  rows, columns, search, searchPlaceholder = "Поиск", filters = [], actions, empty, onRowClick, toolbar, footer, initialSort, initialSearch = "", initialFilters = {}, dense,
}: {
  rows: T[];
  columns: Column<T>[];
  search?: (row: T) => string;
  searchPlaceholder?: string;
  filters?: Filter<T>[];
  actions?: RowAction<T>[];
  empty?: ReactNode;
  onRowClick?: (row: T) => void;
  toolbar?: ReactNode;
  footer?: ReactNode;
  initialSort?: { key: string; dir: "asc" | "desc" };
  initialSearch?: string;
  initialFilters?: Record<string, string>;
  dense?: boolean;
}) {
  const [q, setQ] = useState(initialSearch);
  const [sort, setSort] = useState(initialSort ?? null);
  const [fv, setFv] = useState<Record<string, string>>(initialFilters);

  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    let out = rows.filter((r) => {
      if (needle && search && !search(r).toLowerCase().includes(needle)) return false;
      for (const f of filters) {
        const v = fv[f.key];
        if (v && v !== "__all" && !(f.match ? f.match(r, v) : f.get(r) === v)) return false;
      }
      return true;
    });
    if (sort) {
      const col = columns.find((c) => c.key === sort.key);
      if (col?.sort) {
        const get = col.sort;
        out = [...out].sort((a, b) => {
          const va = get(a), vb = get(b);
          if (va === vb) return 0;
          if (va === null) return 1;
          if (vb === null) return -1;
          const cmp = typeof va === "number" && typeof vb === "number" ? va - vb : String(va).localeCompare(String(vb), "ru");
          return sort.dir === "asc" ? cmp : -cmp;
        });
      }
    }
    return out;
  }, [rows, q, fv, sort, columns, filters, search]);

  const toggleSort = (key: string) =>
    setSort((s) => (!s || s.key !== key ? { key, dir: "asc" } : s.dir === "asc" ? { key, dir: "desc" } : null));

  const hasToolbar = search || filters.length > 0 || toolbar;

  return (
    <div className="min-w-0">
      {hasToolbar && (
        <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
          {search && (
            <div className="relative min-w-[180px] flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={searchPlaceholder} className="h-8 pl-8" aria-label={searchPlaceholder} />
            </div>
          )}
          {filters.map((f) => (
            <Select key={f.key} value={fv[f.key] ?? "__all"} onValueChange={(v) => setFv((s) => ({ ...s, [f.key]: v }))}>
              <SelectTrigger size="sm" className="h-8 min-w-[130px]" aria-label={f.label}>
                <SelectValue placeholder={f.label} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__all">{f.label}: все</SelectItem>
                {f.options.map((o) => (
                  <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          ))}
          {toolbar && <div className="ml-auto flex items-center gap-2">{toolbar}</div>}
        </div>
      )}
      {visible.length === 0 ? (
        <div>{empty ?? <div className="px-4 py-10 text-center text-sm text-muted-foreground">{rows.length ? "Ничего не найдено по фильтрам" : "Нет записей"}</div>}</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                {columns.map((c) => (
                  <th key={c.key} scope="col" className={cn("px-3 py-2 font-medium whitespace-nowrap", c.align === "right" && "text-right", c.hideSm && "hidden md:table-cell", c.className)}>
                    {c.sort ? (
                      <button type="button" onClick={() => toggleSort(c.key)} className={cn("inline-flex items-center gap-1 hover:text-foreground", c.align === "right" && "flex-row-reverse")}>
                        {c.header}
                        {sort?.key === c.key ? sort.dir === "asc" ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" /> : <ChevronsUpDown className="size-3 opacity-40" />}
                      </button>
                    ) : (
                      c.header
                    )}
                  </th>
                ))}
                {actions && <th className="w-10" aria-label="Действия" />}
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <tr
                  key={row.id}
                  className={cn("group border-b last:border-b-0 transition-colors hover:bg-muted/50", onRowClick && "cursor-pointer")}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                >
                  {columns.map((c) => (
                    <td key={c.key} className={cn("px-3 align-middle", dense ? "py-1.5" : "py-2.5", c.align === "right" && "num text-right whitespace-nowrap", c.hideSm && "hidden md:table-cell", c.className)}>
                      {c.cell(row)}
                    </td>
                  ))}
                  {actions && (
                    <td className="px-1 text-right" onClick={(e) => e.stopPropagation()}>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon-sm" aria-label="Действия" className="opacity-60 group-hover:opacity-100">
                            <MoreHorizontal />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {actions.filter((a) => !a.hidden?.(row)).map((a) => (
                            <div key={a.label}>
                              {a.separatorBefore && <DropdownMenuSeparator />}
                              <DropdownMenuItem variant={a.destructive ? "destructive" : "default"} onSelect={() => a.onSelect(row)}>
                                {a.label}
                              </DropdownMenuItem>
                            </div>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
            {footer && <tfoot>{footer}</tfoot>}
          </table>
        </div>
      )}
    </div>
  );
}
