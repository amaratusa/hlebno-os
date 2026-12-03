import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { distanceMeters, isZoneGeometry, pickZoneForPoint, pointInGeometry, type ZoneGeometry } from "@/lib/delivery/geo";
import { EMPTY_PAY_SETTINGS, kmFromMeters, orderPayout, shiftPayout } from "@/lib/delivery/pay";
import { AGGREGATOR_FLOW, fromAggregatorStatus, toAggregatorStatus } from "@/lib/delivery/status";
import { newTrackingToken, yandexMapsRouteUrl, yandexNavigatorUrl } from "@/lib/delivery/nav-link";

describe("геометрия зон", () => {
  it("считает расстояние по прямой (примерно)", () => {
    // ~1 км по меридиану около широты 60°
    const d = distanceMeters({ lat: 59.94, lng: 30.31 }, { lat: 59.949, lng: 30.31 });
    expect(d).toBeGreaterThan(900);
    expect(d).toBeLessThan(1100);
  });

  it("попадает в круг и не попадает за радиусом", () => {
    const g: ZoneGeometry = { type: "Circle", center: [30.31, 59.94], radiusMeters: 500 };
    expect(pointInGeometry(59.94, 30.31, g)).toBe(true);
    expect(pointInGeometry(59.95, 30.31, g)).toBe(false);
  });

  it("попадает в полигон любой формы", () => {
    // простой «квадрат» вокруг точки
    const g: ZoneGeometry = {
      type: "Polygon",
      coordinates: [[[30.30, 59.93], [30.32, 59.93], [30.32, 59.95], [30.30, 59.95], [30.30, 59.93]]],
    };
    expect(pointInGeometry(59.94, 30.31, g)).toBe(true);
    expect(pointInGeometry(59.96, 30.31, g)).toBe(false);
  });

  it("выбирает первую подходящую активную зону", () => {
    const zones = [
      { id: "far", isActive: true, geometry: { type: "Circle", center: [30.5, 60.0], radiusMeters: 100 } },
      { id: "near", isActive: true, geometry: { type: "Circle", center: [30.31, 59.94], radiusMeters: 800 } },
    ];
    expect(pickZoneForPoint(59.94, 30.31, zones)?.id).toBe("near");
    expect(isZoneGeometry({ type: "Polygon", coordinates: [] })).toBe(false);
  });
});

describe("схема оплаты курьера", () => {
  it("суммирует заказ, километры и чаевые, если они включены", () => {
    const s = { ...EMPTY_PAY_SETTINGS, perOrderEnabled: true, perOrderKop: 15000, perKmEnabled: true, perKmKop: 2000, tipsEnabled: true };
    expect(kmFromMeters(2500)).toBe(2.5);
    expect(orderPayout(s, { distanceMeters: 2500, tipKop: 5000 })).toEqual({ orderKop: 15000, kmKop: 5000, tipKop: 5000, totalKop: 25000 });
  });

  it("не считает выключенные части и отбрасывает отрицательные суммы", () => {
    const s = { ...EMPTY_PAY_SETTINGS, perOrderEnabled: false, perOrderKop: 15000, tipsEnabled: false, shiftEnabled: true, shiftKop: -100 };
    expect(orderPayout(s, { tipKop: 8000, distanceMeters: 10000 })).toEqual({ orderKop: 0, kmKop: 0, tipKop: 0, totalKop: 0 });
    expect(shiftPayout(s)).toBe(0);
    expect(shiftPayout({ ...s, shiftKop: 40000 })).toBe(40000);
  });
});

describe("статусы агрегатора", () => {
  it("проецирует статусы ОС в цепочку агрегатора без прыжков", () => {
    expect(toAggregatorStatus("NEW", "PLANNED")).toBe("NEW");
    expect(toAggregatorStatus("CONFIRMED", "PLANNED")).toBe("ACCEPTED_BY_RESTAURANT");
    expect(toAggregatorStatus("IN_PRODUCTION", "PLANNED")).toBe("COOKING");
    expect(toAggregatorStatus("READY", "PLANNED")).toBe("READY");
    expect(toAggregatorStatus("DELIVERING", "IN_TRANSIT")).toBe("TAKEN_BY_COURIER");
    expect(toAggregatorStatus("DONE", "DELIVERED")).toBe("DELIVERED");
    expect(toAggregatorStatus("CANCELLED", "CANCELLED")).toBe("CANCELLED");
  });

  it("разрешает только соседний шаг цепочки агрегатора", () => {
    expect(AGGREGATOR_FLOW.READY).toContain("TAKEN_BY_COURIER");
    expect(AGGREGATOR_FLOW.COOKING).not.toContain("DELIVERED");
    expect(fromAggregatorStatus("TAKEN_BY_COURIER")).toEqual({ order: "DELIVERING", delivery: "IN_TRANSIT" });
  });
});

describe("ссылки навигатора и токен гостя", () => {
  it("строит deep link Навигатора и запасной веб-маршрут", () => {
    expect(yandexNavigatorUrl({ lat: 59.94, lng: 30.31 })).toBe("yandexnavi://build_route_on_map?lat_to=59.940000&lon_to=30.310000");
    expect(yandexMapsRouteUrl({ lat: 59.94, lng: 30.31 })).toContain("yandex.ru/maps/?rtext=~59.940000,30.310000");
  });

  it("выдаёт достаточно длинный случайный токен", () => {
    const a = newTrackingToken();
    const b = newTrackingToken();
    expect(a).toHaveLength(36);
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[0-9a-f]+$/);
  });
});

describe("спутниковый слой карты", () => {
  const keys = ["NEXT_PUBLIC_MAPTILER_KEY", "NEXT_PUBLIC_YANDEX_MAPS_API_KEY", "NEXT_PUBLIC_MAP_SATELLITE_PROVIDER"] as const;
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const k of keys) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
  });
  afterEach(() => {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it("без ключа не включает спутник и честно объясняет почему", async () => {
    const { resolveSatelliteSetup } = await import("@/lib/delivery/map-style");
    const s = resolveSatelliteSetup();
    expect(s.provider).toBe("none");
    expect(s.layers).toEqual([]);
    expect(s.missingHint).toMatch(/MapTiler/);
    expect(s.missingHint).toMatch(/ArcGIS Online/);
  });

  it("с ключом MapTiler берёт гибрид (снимки, подписи и дороги)", async () => {
    process.env.NEXT_PUBLIC_MAPTILER_KEY = "unit-test-maptiler-key";
    const { resolveSatelliteSetup } = await import("@/lib/delivery/map-style");
    const s = resolveSatelliteSetup();
    expect(s.provider).toBe("maptiler");
    expect(s.layers).toHaveLength(1);
    expect(s.layers[0].url).toContain("maps/hybrid");
    expect(s.layers[0].url).toContain("unit-test-maptiler-key");
    expect(s.layers[0].attribution).toMatch(/MapTiler/);
    expect(s.missingHint).toBeNull();
  });

  it("с ключом Яндекса берёт спутник и схему подписей, если провайдер выбран явно", async () => {
    process.env.NEXT_PUBLIC_MAP_SATELLITE_PROVIDER = "yandex";
    process.env.NEXT_PUBLIC_YANDEX_MAPS_API_KEY = "unit-test-yandex-key";
    const { resolveSatelliteSetup } = await import("@/lib/delivery/map-style");
    const s = resolveSatelliteSetup();
    expect(s.provider).toBe("yandex");
    expect(s.layers[0].url).toContain("tiles.api-maps.yandex.ru");
    expect(s.layers[0].url).toContain("l=sat,skl");
    expect(s.layers[0].url).toContain("unit-test-yandex-key");
  });
});
