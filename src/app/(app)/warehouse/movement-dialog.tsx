"use client";

import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { EntityFormDialog, type Field } from "@/components/kit/entity-form";
import { api } from "@/lib/api-client";
import { MOVEMENT_TYPE_LABELS, options } from "@/lib/labels";
import { todayMsk } from "@/lib/dates";

type Opt = { value: string; label: string };
const MANUAL = ["RECEIPT", "ISSUE", "TRANSFER", "WRITE_OFF", "ADJUSTMENT"] as const;

export function movementFields(o: { warehouses: Opt[]; items: Opt[] }): Field[] {
  return [
    { name: "type", label: "Операция", type: "select", required: true, options: options(MOVEMENT_TYPE_LABELS).filter((x) => (MANUAL as readonly string[]).includes(x.value)) },
    { name: "date", label: "Дата", type: "date", required: true },
    { name: "itemId", label: "Позиция", type: "select", required: true, options: o.items, wide: true },
    { name: "warehouseId", label: "Склад", type: "select", required: true, options: o.warehouses },
    { name: "toWarehouseId", label: "Склад-получатель", type: "select", options: o.warehouses, showIf: (v) => v.type === "TRANSFER" },
    { name: "qtyMilli", label: "Количество", type: "qty", required: true, signed: true, hint: "Для корректировки: минус — недостача, плюс — излишек" },
    { name: "unitCostKop", label: "Цена за единицу", type: "money", showIf: (v) => v.type === "RECEIPT", hint: "Обновит учётную цену позиции" },
    { name: "batchCode", label: "Партия", type: "text", showIf: (v) => v.type === "RECEIPT" },
    { name: "expiryDate", label: "Годен до", type: "date", showIf: (v) => v.type === "RECEIPT" },
    { name: "reason", label: "Основание / причина", type: "text", wide: true, hint: "Обязательно для списания" },
  ];
}

export function MovementDialog({ open, onOpenChange, warehouses, items, initial }: {
  open: boolean; onOpenChange: (o: boolean) => void; warehouses: Opt[]; items: Opt[]; initial?: Record<string, unknown>;
}) {
  const router = useRouter();
  return (
    <EntityFormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Складская операция"
      description="Расход, перемещение и списание не могут превысить остаток. Каждая операция пишется в журнал."
      fields={movementFields({ warehouses, items })}
      initial={{ type: "RECEIPT", date: todayMsk(), warehouseId: warehouses[0]?.value, ...initial }}
      onSubmit={async (payload) => {
        await api("POST", "/stock/movements", payload);
        toast.success("Операция проведена");
        router.refresh();
      }}
    />
  );
}
