"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export function AuditFilters({ entityTypes, entityType, action }: { entityTypes: Record<string, string>; entityType: string; action: string }) {
  const router = useRouter();
  const [a, setA] = useState(action);
  const go = (et: string, ac: string) => {
    const p = new URLSearchParams();
    if (et) p.set("entityType", et);
    if (ac) p.set("action", ac);
    router.push(`/audit?${p.toString()}`);
  };
  return (
    <div className="flex flex-wrap gap-2">
      <Select value={entityType || "ALL"} onValueChange={(v) => go(v === "ALL" ? "" : v, a)}>
        <SelectTrigger size="sm" className="w-48"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="ALL">Все объекты</SelectItem>
          {Object.entries(entityTypes).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
        </SelectContent>
      </Select>
      <form onSubmit={(e) => { e.preventDefault(); go(entityType, a); }}>
        <Input value={a} onChange={(e) => setA(e.target.value)} placeholder="Действие, напр. login" className="h-8 w-48" aria-label="Фильтр по действию" />
      </form>
    </div>
  );
}
