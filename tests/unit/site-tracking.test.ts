import { describe, it, expect } from "vitest";
import { buildSiteOrderTracking, COURIER_STALE_MS } from "@/lib/delivery/site-tracking";

const NOW = Date.parse("2026-12-23T09:00:00.000Z");

const BASE_ACTIVE = {
  status: "DELIVERING",
  isDelivery: true,
  addressLat: 60.0112,
  addressLng: 30.2615,
  outlet: {
    name: "ладно. Приморский",
    address: "ул. Камышовая, 7",
    lat: 60.0061,
    lng: 30.2512,
  },
  delivery: {
    status: "IN_TRANSIT",
    carrier: "OWN",
    lastLat: 60.0085,
    lastLng: 30.2564,
    lastLocatedAt: new Date(NOW - 30_000),
  },
};

describe("buildSiteOrderTracking", () => {
  it("returns visible tracking with fresh courier coordinates for active own delivery", () => {
    const res = buildSiteOrderTracking(BASE_ACTIVE, NOW);
    expect(res).toEqual({
      visible: true,
      deliveryStatus: "IN_TRANSIT",
      outlet: {
        name: "ладно. Приморский",
        address: "ул. Камышовая, 7",
        lat: 60.0061,
        lng: 30.2512,
      },
      destination: { lat: 60.0112, lng: 30.2615 },
      courier: {
        lat: 60.0085,
        lng: 30.2564,
        updatedAt: new Date(NOW - 30_000).toISOString(),
        stale: false,
      },
    });
  });

  it("marks courier signal as stale when older than 3 minutes", () => {
    const res = buildSiteOrderTracking(
      {
        ...BASE_ACTIVE,
        delivery: {
          ...BASE_ACTIVE.delivery,
          lastLocatedAt: new Date(NOW - COURIER_STALE_MS - 1_000),
        },
      },
      NOW,
    );
    expect(res.visible).toBe(true);
    if (res.visible) {
      expect(res.courier?.stale).toBe(true);
    }
  });

  it("returns courier: null when courier has not shared GPS yet", () => {
    const res = buildSiteOrderTracking(
      {
        ...BASE_ACTIVE,
        delivery: {
          status: "ASSIGNED",
          carrier: "OWN",
          lastLat: null,
          lastLng: null,
          lastLocatedAt: null,
        },
      },
      NOW,
    );
    expect(res.visible).toBe(true);
    if (res.visible) {
      expect(res.deliveryStatus).toBe("ASSIGNED");
      expect(res.courier).toBeNull();
      expect(res.outlet).not.toBeNull();
      expect(res.destination).not.toBeNull();
    }
  });

  it("hides tracking completely for pickup orders", () => {
    const res = buildSiteOrderTracking({ ...BASE_ACTIVE, isDelivery: false }, NOW);
    expect(res).toEqual({ visible: false });
    expect("courier" in res).toBe(false);
    expect("destination" in res).toBe(false);
    expect("outlet" in res).toBe(false);
  });

  it("hides tracking for aggregator deliveries and flags aggregator: true", () => {
    const res = buildSiteOrderTracking(
      {
        ...BASE_ACTIVE,
        delivery: { ...BASE_ACTIVE.delivery, carrier: "YANDEX" },
      },
      NOW,
    );
    expect(res).toEqual({ visible: false, aggregator: true });
    expect("courier" in res).toBe(false);
    expect("destination" in res).toBe(false);
  });

  it.each(["DONE", "CANCELLED"] as const)(
    "hides tracking and strips all coordinates when order.status is %s",
    (status) => {
      const res = buildSiteOrderTracking({ ...BASE_ACTIVE, status }, NOW);
      expect(res).toEqual({ visible: false });
      expect(Object.keys(res)).toEqual(["visible"]);
    },
  );

  it.each(["DELIVERED", "CANCELLED", "FAILED"] as const)(
    "hides tracking and strips all coordinates when delivery.status is %s",
    (deliveryStatus) => {
      const res = buildSiteOrderTracking(
        {
          ...BASE_ACTIVE,
          delivery: { ...BASE_ACTIVE.delivery, status: deliveryStatus },
        },
        NOW,
      );
      expect(res).toEqual({ visible: false });
      expect(Object.keys(res)).toEqual(["visible"]);
    },
  );

  it("safely nullifies invalid coordinates", () => {
    const res = buildSiteOrderTracking(
      {
        ...BASE_ACTIVE,
        addressLat: 95,
        addressLng: 30.2,
        outlet: { name: "ладно.", address: null, lat: Number.NaN, lng: 30.2 },
        delivery: {
          ...BASE_ACTIVE.delivery,
          lastLat: 60.0,
          lastLng: 200,
        },
      },
      NOW,
    );
    expect(res.visible).toBe(true);
    if (res.visible) {
      expect(res.outlet).toBeNull();
      expect(res.destination).toBeNull();
      expect(res.courier).toBeNull();
    }
  });
});
