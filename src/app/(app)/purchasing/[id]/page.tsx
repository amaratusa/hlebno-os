import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { getPurchaseOrder } from "@/server/services/ops/purchasing";
import { attachmentsOf } from "@/server/services/attachments";
import { orNotFound } from "@/server/page-utils";
import { accountOptions, legalEntityOptions, stockItemOptions, supplierOptions, warehouseOptions } from "@/server/options";
import { telegramConfig } from "@/server/telegram/config";
import { PurchaseOrderView } from "./po-view";

export const metadata: Metadata = { title: "Заявка поставщику" };

export default async function PurchaseOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePagePerm("purchasing.view");
  const { id } = await params;
  const po = await orNotFound(getPurchaseOrder(ctx, id));
  const [attachments, entities, suppliers, warehouses, items, accounts] = await Promise.all([
    attachmentsOf("purchaseOrder", id), legalEntityOptions(ctx), supplierOptions(), warehouseOptions(ctx), stockItemOptions(["RAW", "PACKAGING", "OTHER"]),
    can(ctx, "finance.edit") || can(ctx, "finance.request") ? accountOptions(ctx) : Promise.resolve([]),
  ]);
  return (
    <PurchaseOrderView
      po={po as never}
      attachments={attachments}
      opts={{ entities, suppliers, warehouses, items: items.map((i) => ({ value: i.value, label: i.label, unit: i.unit, priceKop: i.costKop })), accounts }}
      perms={{ edit: can(ctx, "purchasing.edit"), approve: can(ctx, "purchasing.approve"), receive: can(ctx, "purchasing.edit") || can(ctx, "warehouse.edit"), expense: accounts.length > 0, notify: !!telegramConfig() && !ctx.terminal && !ctx.viaPin && can(ctx, "purchasing.edit") }}
    />
  );
}
