/** Переходы статусов доставки и проекция в статусы заказа и агрегаторов. */

export const DELIVERY_ACTIVE = ["PLANNED", "ASSIGNED", "PICKED_UP", "IN_TRANSIT", "PROBLEM"] as const;

export const COURIER_STATUSES = ["PICKED_UP", "IN_TRANSIT", "DELIVERED", "FAILED", "PROBLEM"] as const;

export const DELIVERY_FLOW: Record<string, string[]> = {
  PLANNED: ["ASSIGNED", "CANCELLED"],
  ASSIGNED: ["PICKED_UP", "IN_TRANSIT", "DELIVERED", "PLANNED", "CANCELLED", "PROBLEM", "FAILED"],
  PICKED_UP: ["IN_TRANSIT", "DELIVERED", "FAILED", "PROBLEM", "ASSIGNED"],
  IN_TRANSIT: ["DELIVERED", "FAILED", "PROBLEM", "PICKED_UP"],
  PROBLEM: ["ASSIGNED", "PICKED_UP", "IN_TRANSIT", "DELIVERED", "FAILED", "CANCELLED"],
  DELIVERED: [],
  FAILED: ["ASSIGNED", "PLANNED"],
  CANCELLED: ["PLANNED"],
};

/**
 * Что может нажать свой курьер: строго по порядку «Назначен → Забрал → В пути → Доставлено», без пропусков и возврата назад.
 * «Проблема» — с любого активного шага, возобновить можно только с того места, где остановились (pickedUp — был ли заказ забран).
 * Руководитель с delivery.edit этим списком не ограничен (DELIVERY_FLOW не применяется к его ручке).
 */
export function courierAllowedStatuses(status: string, pickedUp: boolean): string[] {
  switch (status) {
    case "ASSIGNED": return ["PICKED_UP", "PROBLEM"];
    case "PICKED_UP": return ["IN_TRANSIT", "PROBLEM"];
    case "IN_TRANSIT": return ["DELIVERED", "FAILED", "PROBLEM"];
    case "PROBLEM": return [pickedUp ? "IN_TRANSIT" : "PICKED_UP", "FAILED"];
    default: return [];
  }
}

export type AggregatorStatus = "NEW" | "ACCEPTED_BY_RESTAURANT" | "COOKING" | "READY" | "TAKEN_BY_COURIER" | "DELIVERED" | "CANCELLED";

/** Статусы кухни, которые ставим мы (для заказа агрегатора свой курьер не назначается). */
export const KITCHEN_STATUSES = ["NEW", "CONFIRMED", "IN_PRODUCTION", "READY", "CANCELLED"] as const;

export function toAggregatorStatus(orderStatus: string, deliveryStatus: string | null): AggregatorStatus {
  if (orderStatus === "CANCELLED" || deliveryStatus === "CANCELLED") return "CANCELLED";
  if (deliveryStatus === "DELIVERED" || orderStatus === "DONE") return "DELIVERED";
  if (deliveryStatus === "PICKED_UP" || deliveryStatus === "IN_TRANSIT" || orderStatus === "DELIVERING") return "TAKEN_BY_COURIER";
  if (orderStatus === "READY") return "READY";
  if (orderStatus === "IN_PRODUCTION") return "COOKING";
  if (orderStatus === "CONFIRMED") return "ACCEPTED_BY_RESTAURANT";
  return "NEW";
}

export function fromAggregatorStatus(status: AggregatorStatus): { order: string; delivery?: string } {
  switch (status) {
    case "NEW": return { order: "NEW" };
    case "ACCEPTED_BY_RESTAURANT": return { order: "CONFIRMED" };
    case "COOKING": return { order: "IN_PRODUCTION" };
    case "READY": return { order: "READY" };
    case "TAKEN_BY_COURIER": return { order: "DELIVERING", delivery: "IN_TRANSIT" };
    case "DELIVERED": return { order: "DONE", delivery: "DELIVERED" };
    case "CANCELLED": return { order: "CANCELLED", delivery: "CANCELLED" };
  }
}

export const AGGREGATOR_FLOW: Record<AggregatorStatus, AggregatorStatus[]> = {
  NEW: ["ACCEPTED_BY_RESTAURANT", "CANCELLED"],
  ACCEPTED_BY_RESTAURANT: ["COOKING", "CANCELLED"],
  COOKING: ["READY", "CANCELLED"],
  READY: ["TAKEN_BY_COURIER", "CANCELLED"],
  TAKEN_BY_COURIER: ["DELIVERED", "CANCELLED"],
  DELIVERED: [],
  CANCELLED: [],
};
