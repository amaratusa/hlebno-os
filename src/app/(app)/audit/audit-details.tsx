"use client";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";

export function AuditDetails({ before, after }: { before: unknown; after: unknown }) {
  return (
    <Popover>
      <PopoverTrigger asChild><Button variant="ghost" size="xs">Изменения</Button></PopoverTrigger>
      <PopoverContent align="end" className="max-h-96 w-[min(560px,90vw)] overflow-auto text-xs">
        <div className="grid gap-3 sm:grid-cols-2">
          <div><div className="mb-1 font-medium">До</div><pre className="whitespace-pre-wrap break-all text-muted-foreground">{before == null ? "—" : JSON.stringify(before, null, 2)}</pre></div>
          <div><div className="mb-1 font-medium">После</div><pre className="whitespace-pre-wrap break-all">{after == null ? "—" : JSON.stringify(after, null, 2)}</pre></div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
