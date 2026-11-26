import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, Scale } from "lucide-react";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { comparePrices } from "@/server/services/suppliers";
import { EmptyState, PageHeader, Section } from "@/components/kit/page";
import { formatRub } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Сравнение цен" };

export default async function ComparePage() {
  const ctx = await requirePagePerm("suppliers.view");
  const groups = await comparePrices(ctx);
  return (
    <>
      <Link href="/suppliers" className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"><ArrowLeft className="size-3" /> Поставщики</Link>
      <PageHeader title="Сравнение цен поставщиков" description="Последняя цена каждого поставщика по позиции. Позиции сопоставляются по названию и единице измерения." />
      <Section padded>
        {groups.length === 0 ? (
          <EmptyState icon={<Scale />} title="Нет цен для сравнения" description="Добавьте цены в карточках поставщиков." />
        ) : (
          <div className="divide-y">
            {groups.map((g) => (
              <div key={`${g.itemName}|${g.unit}`} className="py-3">
                <div className="mb-1.5 flex items-baseline justify-between gap-2">
                  <div className="font-medium">{g.itemName} <span className="text-xs font-normal text-muted-foreground">за {g.unit}</span></div>
                  {g.offers.length > 1 && <div className="text-xs text-muted-foreground">разброс <span className="num">{formatRub(g.spreadKop)}</span></div>}
                </div>
                <ul className="space-y-1 text-sm">
                  {g.offers.map((o, i) => (
                    <li key={o.supplierId} className={cn("flex items-center gap-3 rounded-md px-2 py-1", i === 0 && g.offers.length > 1 && "bg-olive/10")}>
                      <Link href={`/suppliers/${o.supplierId}`} className="flex-1 hover:underline">{o.supplierName}</Link>
                      <span className="num text-xs text-muted-foreground">с {formatDate(o.validFrom)}</span>
                      <span className={cn("num w-28 text-right", i === 0 && g.offers.length > 1 && "font-semibold text-olive")}>{formatRub(o.priceKop)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </Section>
    </>
  );
}
