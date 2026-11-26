"use client";

import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

/** Экспорт в Excel/PDF через /api/v1/export-ops/{kind}. */
export function ExportMenu({ kind, params = {} }: { kind: string; params?: Record<string, string | undefined> }) {
  const url = (format: string) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) p.set(k, v);
    p.set("format", format);
    return `/api/v1/export-ops/${kind}?${p.toString()}`;
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button size="sm" variant="outline"><Download /> Экспорт</Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem asChild><a href={url("xlsx")}>Excel (.xlsx)</a></DropdownMenuItem>
        <DropdownMenuItem asChild><a href={url("pdf")}>PDF</a></DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
