"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import { CheckCircle2, FilePlus2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EmptyState, PageHeader, Section } from "@/components/kit/page";
import { formatRub } from "@/lib/money";
import { formatQty } from "@/lib/labels";

interface Row { itemId: string; name: string; unit: string; supplier: { id: string; name: string } | null; costKop: number | null; onHandMilli: number; minMilli: number | null; plannedUseMilli: number; onOrderMilli: number; recommendMilli: number }

export function RecommendationsView({ rows, days, canEdit }: { rows: Row[]; days: number; canEdit: boolean }) {
  const router = useRouter();
  const groups = new Map<string, { supplier: Row["supplier"]; rows: Row[] }>();
  for (const r of rows) {
    const k = r.supplier?.id ?? "none";
    const g = groups.get(k) ?? { supplier: r.supplier, rows: [] };
    g.rows.push(r);
    groups.set(k, g);
  }
  const link = (g: { supplier: Row["supplier"]; rows: Row[] }) =>
    `/purchasing/new?${g.supplier ? `supplierId=${g.supplier.id}&` : ""}lines=${g.rows.map((r) => `${r.itemId}:${r.recommendMilli}:${r.costKop ?? 0}`).join(",")}`;
  return (
    <>
      <PageHeader
        title="Рекомендации к закупке"
        description="Потребность = расход по плану производства на горизонт + минимальный остаток − текущий остаток − уже заказано. Это подсказка: заявку проверяет и подтверждает человек."
        actions={
          <Select value={String(days)} onValueChange={(v) => router.push(`/purchasing/recommendations?days=${v}`)}>
            <SelectTrigger className="h-8 w-40" aria-label="Горизонт"><SelectValue /></SelectTrigger>
            <SelectContent>{[3, 7, 14, 30].map((d) => <SelectItem key={d} value={String(d)}>План на {d} дн.</SelectItem>)}</SelectContent>
          </Select>
        }
      />
      {rows.length === 0 ? (
        <Section padded><EmptyState icon={<CheckCircle2 />} title="Закупать ничего не нужно" description="Остатков хватает на план производства, минимальные остатки соблюдены. Рекомендации появятся, когда будут заведены минимальные остатки и производственный план." /></Section>
      ) : (
        <div className="space-y-4">
          {[...groups.values()].map((g) => {
            const sum = g.rows.reduce((s, r) => s + (r.costKop === null ? 0 : Math.round((r.recommendMilli * r.costKop) / 1000)), 0);
            return (
              <Section key={g.supplier?.id ?? "none"} title={g.supplier?.name ?? "Поставщик не указан"} description={`Позиций: ${g.rows.length} · оценка: ${formatRub(sum)}`}
                actions={canEdit && <Button size="sm" asChild><Link href={link(g)}><FilePlus2 /> Создать заявку</Link></Button>}>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="text-xs text-muted-foreground"><tr className="border-b">
                      <th className="px-3 py-2 text-left font-medium">Позиция</th>
                      <th className="px-3 py-2 text-right font-medium">Остаток</th>
                      <th className="hidden px-3 py-2 text-right font-medium sm:table-cell">План расхода</th>
                      <th className="hidden px-3 py-2 text-right font-medium sm:table-cell">Минимум</th>
                      <th className="hidden px-3 py-2 text-right font-medium sm:table-cell">В заказе</th>
                      <th className="px-3 py-2 text-right font-medium">Купить</th>
                    </tr></thead>
                    <tbody>
                      {g.rows.map((r) => (
                        <tr key={r.itemId} className="border-b last:border-0">
                          <td className="px-3 py-2">{r.name}</td>
                          <td className="num px-3 py-2 text-right">{formatQty(r.onHandMilli, r.unit)}</td>
                          <td className="num hidden px-3 py-2 text-right sm:table-cell">{formatQty(r.plannedUseMilli)}</td>
                          <td className="num hidden px-3 py-2 text-right sm:table-cell">{formatQty(r.minMilli)}</td>
                          <td className="num hidden px-3 py-2 text-right sm:table-cell">{formatQty(r.onOrderMilli)}</td>
                          <td className="num px-3 py-2 text-right font-medium">{formatQty(r.recommendMilli, r.unit)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Section>
            );
          })}
        </div>
      )}
    </>
  );
}
