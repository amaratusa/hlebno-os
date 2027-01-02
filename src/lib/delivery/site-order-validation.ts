import { z } from "zod";
import { badRequest } from "@/server/errors";

export const DELIVERY_ADDRESS_REQUIRED_MESSAGE =
  "Выберите реальный адрес доставки из подсказок или на карте";

export const DELIVERY_CASH_FORBIDDEN_MESSAGE =
  "Доставку нельзя оплатить наличными — выберите онлайн-оплату";

export function isDemoPlaceholderAddress(address: string): boolean {
  return /примерная/i.test(address);
}

export function hasValidDeliveryCoordinates(lat: unknown, lng: unknown): lat is number {
  if (typeof lat !== "number" || typeof lng !== "number") return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  if (lat === 0 && lng === 0) return false;
  return true;
}

export const createSiteOrderSchema = z.object({
  items: z
    .array(
      z.object({
        slug: z.string().trim().min(1).optional(),
        productId: z.string().trim().min(1).optional(),
        qty: z.number().int().min(1).max(99),
      }),
    )
    .min(1, "Корзина пуста")
    .max(50),
  method: z.enum(["delivery", "pickup"]).default("delivery"),
  name: z.string().trim().min(1, "Укажите имя").max(100),
  phone: z.string().trim().min(5, "Укажите телефон").max(32),
  email: z.string().trim().max(254).optional().nullable(),
  address: z.string().trim().max(300).optional().nullable(),
  addressLat: z.unknown().optional().nullable(),
  addressLng: z.unknown().optional().nullable(),
  comment: z.string().trim().max(500).optional().nullable(),
  dueAt: z.string().trim().max(64).optional().nullable(),
  dueEndAt: z.string().trim().max(64).optional().nullable(),
  paymentMethod: z.preprocess(
    (v) => (typeof v === "string" ? v.trim().toLowerCase() : v),
    z.enum(["card", "sbp", "cash"]).default("card"),
  ),
  useBonuses: z.boolean().default(false),
  bonusAmount: z.number().int().min(0).optional(),
});

export type ValidatedSiteOrderInput = Omit<
  z.infer<typeof createSiteOrderSchema>,
  "address" | "addressLat" | "addressLng"
> & {
  isDelivery: boolean;
  address: string | null;
  addressLat: number | null;
  addressLng: number | null;
};

export function parseAndValidateSiteOrder(raw: unknown): ValidatedSiteOrderInput {
  const parsed = createSiteOrderSchema.parse(raw);
  const isDelivery = parsed.method === "delivery";

  if (isDelivery) {
    const trimmedAddress = (parsed.address ?? "").trim();
    if (
      trimmedAddress.length < 4 ||
      isDemoPlaceholderAddress(trimmedAddress) ||
      !hasValidDeliveryCoordinates(parsed.addressLat, parsed.addressLng)
    ) {
      throw badRequest(DELIVERY_ADDRESS_REQUIRED_MESSAGE);
    }
    if (parsed.paymentMethod === "cash") {
      throw badRequest(DELIVERY_CASH_FORBIDDEN_MESSAGE);
    }
    return {
      ...parsed,
      isDelivery: true,
      address: trimmedAddress,
      addressLat: parsed.addressLat,
      addressLng: parsed.addressLng as number,
    };
  }

  return {
    ...parsed,
    isDelivery: false,
    address: parsed.address ? parsed.address.trim() || null : null,
    addressLat: null,
    addressLng: null,
  };
}
