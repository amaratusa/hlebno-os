/**
 * Формирование безопасного объекта живого трекинга доставки для сайта ладно.
 * Жёсткое правило приватности: после завершения/отмены заказа или доставки
 * возвращается только { visible: false } — без координат курьера, адреса и точки.
 */

export const COURIER_STALE_MS = 3 * 60 * 1000;

const CLOSED_ORDER_STATUSES = new Set(["DONE", "CANCELLED"]);
const CLOSED_DELIVERY_STATUSES = new Set(["DELIVERED", "CANCELLED", "FAILED"]);

export type SiteTrackingOutlet = {
  name: string;
  address: string | null;
  lat: number;
  lng: number;
};

export type SiteTrackingDestination = {
  lat: number;
  lng: number;
};

export type SiteTrackingCourier = {
  lat: number;
  lng: number;
  updatedAt: string;
  stale: boolean;
};

export type SiteTracking =
  | { visible: false; aggregator?: true }
  | {
      visible: true;
      deliveryStatus: string;
      outlet: SiteTrackingOutlet | null;
      destination: SiteTrackingDestination | null;
      courier: SiteTrackingCourier | null;
    };

export type SiteTrackingInput = {
  status: string;
  isDelivery: boolean;
  addressLat?: number | null;
  addressLng?: number | null;
  outlet?: {
    name: string;
    address?: string | null;
    lat?: number | null;
    lng?: number | null;
  } | null;
  delivery?: {
    status: string;
    carrier?: string | null;
    lastLat?: number | null;
    lastLng?: number | null;
    lastLocatedAt?: Date | null;
  } | null;
};

function isValidCoord(lat: unknown, lng: unknown): lat is number {
  return (
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

export function buildSiteOrderTracking(order: SiteTrackingInput, now = Date.now()): SiteTracking {
  if (!order.isDelivery) {
    return { visible: false };
  }
  if (CLOSED_ORDER_STATUSES.has(order.status)) {
    return { visible: false };
  }
  const delivery = order.delivery ?? null;
  if (delivery && CLOSED_DELIVERY_STATUSES.has(delivery.status)) {
    return { visible: false };
  }
  if (delivery && delivery.carrier && delivery.carrier !== "OWN") {
    return { visible: false, aggregator: true };
  }

  const outlet =
    order.outlet && isValidCoord(order.outlet.lat, order.outlet.lng)
      ? {
          name: order.outlet.name,
          address: order.outlet.address ?? null,
          lat: order.outlet.lat,
          lng: order.outlet.lng as number,
        }
      : null;

  const destination = isValidCoord(order.addressLat, order.addressLng)
    ? { lat: order.addressLat, lng: order.addressLng as number }
    : null;

  const courier =
    delivery &&
    isValidCoord(delivery.lastLat, delivery.lastLng) &&
    delivery.lastLocatedAt instanceof Date &&
    !Number.isNaN(delivery.lastLocatedAt.getTime())
      ? {
          lat: delivery.lastLat,
          lng: delivery.lastLng as number,
          updatedAt: delivery.lastLocatedAt.toISOString(),
          stale: now - delivery.lastLocatedAt.getTime() > COURIER_STALE_MS,
        }
      : null;

  return {
    visible: true,
    deliveryStatus: delivery?.status ?? "PLANNED",
    outlet,
    destination,
    courier,
  };
}
