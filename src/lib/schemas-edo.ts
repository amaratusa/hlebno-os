import { z } from "zod";

const id = z.string().trim().min(1).max(40);
const reason = z.string().trim().min(5, "Укажите причину (не короче 5 символов)").max(500);

export const edoMapLineSchema = z.object({ stockItemId: id.optional(), create: z.boolean().optional() })
  .refine((v) => !!v.stockItemId !== !!v.create, { message: "Выберите позицию склада или создайте новую" });
export const edoPatchSchema = z.object({
  purchaseOrderId: id.nullable().optional(),
  outletId: id.nullable().optional(),
  supplierId: id.nullable().optional(),
  createSupplier: z.boolean().optional(),
});
export const edoReceiptSchema = z.object({ warehouseId: id.optional(), acceptDiscrepancy: z.boolean().default(false) });
export const edoSignSchema = z.object({ confirmEmulation: z.boolean().default(false), withoutReceipt: z.boolean().default(false) });
export const edoReasonSchema = z.object({ reason });
export const edoSettingsSchema = z.object({ operator: z.enum(["EMULATOR", "DIADOC", "SABY"]).optional(), vatInCost: z.boolean().optional() });
export const edoIncomingSchema = z.object({ orderId: id.optional(), discrepancy: z.boolean().default(false) });
