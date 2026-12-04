import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { legalEntityOptions, stockItemOptions, supplierOptions, warehouseOptions } from "@/server/options";
import { EmptyState, PageHeader } from "@/components/kit/page";
import { PurchaseOrderForm } from "../order-form";

export const metadata: Metadata = { title: "Новая заявка" };

export default async function NewPurchasePage({ searchParams }: { searchParams: Promise<{ supplierId?: string; warehouseId?: string; lines?: string }> }) {
  const ctx = await requirePagePerm("purchasing.edit");
  const sp = await searchParams;
  const [entities, suppliers, warehouses, items] = await Promise.all([legalEntityOptions(ctx), supplierOptions(), warehouseOptions(ctx), stockItemOptions(["RAW", "PACKAGING", "OTHER"])]);
  // lines=itemId:qtyMilli:priceKop,… — из рекомендаций к закупке.
  const lines = (sp.lines ?? "").split(",").filter(Boolean).map((s) => {
    const [itemId, q, p] = s.split(":");
    return { itemId, qtyMilli: Number(q) || 0, priceKop: Number(p) || 0 };
  }).filter((l) => items.some((i) => i.value === l.itemId));
  const warehouse = warehouses.find(w => w.value === sp.warehouseId);
  const missing = !suppliers.length ? "поставщика" : !warehouses.length ? "склад" : !items.length ? "номенклатуру сырья" : null;
  return (
    <>
      <Link href="/purchasing" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> Закупки</Link>
      <PageHeader title="Новая заявка поставщику" description="Сохраняется черновиком. Подтверждает заявку ответственный с правом согласования закупок." />
      {missing ? (
        <EmptyState title={`Сначала заведите ${missing}`} description="Заявка ссылается на поставщика, склад приёмки и позиции номенклатуры." />
      ) : (
        <PurchaseOrderForm initial={{ supplierId: suppliers.some(s => s.value === sp.supplierId) ? sp.supplierId : undefined, warehouseId: warehouse?.value, legalEntityId: warehouse?.legalEntityId, lines }} entities={entities} suppliers={suppliers} warehouses={warehouses}
          items={items.map((i) => ({ value: i.value, label: i.label, unit: i.unit, priceKop: i.costKop }))} />
      )}
    </>
  );
}
