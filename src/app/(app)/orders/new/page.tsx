import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { PageHeader } from "@/components/kit/page";
import { OrderForm } from "../order-form";
import { orderOpts } from "../opts";

export const metadata: Metadata = { title: "Новый заказ" };

export default async function NewOrderPage({ searchParams }: { searchParams: Promise<{ customerId?: string }> }) {
  const ctx = await requirePagePerm("orders.edit");
  const { customerId } = await searchParams;
  const opts = await orderOpts(ctx);
  return (
    <>
      <Link href="/orders" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> Заказы</Link>
      <PageHeader title="Новый заказ" description="Цены подставляются из ассортимента; их можно изменить. Промокод проверяется на сервере." />
      <OrderForm initial={{ customerId: opts.customers.some((c) => c.value === customerId) ? customerId : null }} opts={opts} />
    </>
  );
}
