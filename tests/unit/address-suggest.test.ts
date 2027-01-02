import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/db", () => ({
  db: {
    deliveryZone: { findMany: vi.fn(async () => []) },
    outlet: { findMany: vi.fn(async () => []) },
  },
}));

import {
  buildPublicMapConfig,
  clearAddressCache,
  geolocateSiteAddress,
  matchZoneForCoords,
  suggestSiteAddress,
  type PublicDeliveryZone,
} from "@/server/site/address-suggest";

const PRIMORSKY_CIRCLE_ZONE: PublicDeliveryZone = {
  id: "z-primorsky",
  name: "Приморский район",
  priceKop: 20000,
  minOrderKop: 70000,
  freeFromKop: 200000,
  geometry: {
    type: "Circle",
    center: [30.254, 60.006], // [lng, lat]
    radiusMeters: 3000,
  },
  isActive: true,
};

const POLYGON_ZONE: PublicDeliveryZone = {
  id: "z-poly",
  name: "Центральный квадрат",
  priceKop: 0,
  minOrderKop: 100000,
  freeFromKop: 100000,
  geometry: {
    type: "Polygon",
    coordinates: [
      [
        [30.20, 59.98],
        [30.30, 59.98],
        [30.30, 60.03],
        [30.20, 60.03],
        [30.20, 59.98],
      ],
    ],
  },
  isActive: true,
};

const ZONE_WITHOUT_GEOMETRY: PublicDeliveryZone = {
  id: "z-no-geo",
  name: "Приморский район",
  priceKop: 20000,
  minOrderKop: null,
  freeFromKop: null,
  geometry: null,
  isActive: true,
};

afterEach(() => {
  clearAddressCache();
  vi.restoreAllMocks();
});

describe("address-suggest", () => {
  it("validates suggest query length and count", async () => {
    await expect(suggestSiteAddress({ query: "Ав" }, { apiKey: "", zones: [] })).rejects.toThrow();
    await expect(suggestSiteAddress({ query: "   " }, { apiKey: "", zones: [] })).rejects.toThrow();
    await expect(suggestSiteAddress({ query: "a".repeat(201) }, { apiKey: "", zones: [] })).rejects.toThrow();
    await expect(suggestSiteAddress({ query: "Авиа", count: 10 }, { apiKey: "", zones: [] })).rejects.toThrow();
  });

  it("validates geolocate lat/lon bounds", async () => {
    await expect(geolocateSiteAddress({ lat: 95, lon: 30 }, { apiKey: "", zones: [] })).rejects.toThrow();
    await expect(geolocateSiteAddress({ lat: 60, lon: -190 }, { apiKey: "", zones: [] })).rejects.toThrow();
    await expect(geolocateSiteAddress({ lat: Number.NaN, lon: 30 }, { apiKey: "", zones: [] })).rejects.toThrow();
  });

  it("returns configured: false honestly when DADATA_API_KEY is missing", async () => {
    const s = await suggestSiteAddress({ query: "Авиа" }, { apiKey: "", zones: [PRIMORSKY_CIRCLE_ZONE], city: "Санкт-Петербург" });
    expect(s).toEqual({ configured: false, mode: "unconfigured", suggestions: [] });

    const gInside = await geolocateSiteAddress({ lat: 60.006, lon: 30.254 }, { apiKey: "", zones: [PRIMORSKY_CIRCLE_ZONE] });
    expect(gInside.configured).toBe(false);
    expect(gInside.address).toBeNull();
    expect(gInside.zoneMatch.checked).toBe(true);
    expect(gInside.zoneMatch.inZone).toBe(true);
    expect(gInside.zoneMatch.zone?.id).toBe("z-primorsky");
  });

  it("parses DaData suggest payload and computes zoneMatch for circle and polygon", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          suggestions: [
            {
              value: "г Санкт-Петербург, Авиационная ул, д 10",
              unrestricted_value: "196135, г Санкт-Петербург, Авиационная ул, д 10",
              data: {
                city: "Санкт-Петербург",
                city_with_type: "г Санкт-Петербург",
                city_district_with_type: "Приморский р-н",
                street_with_type: "Авиационная ул",
                house_type: "д",
                house: "10",
                postal_code: "196135",
                fias_id: "fias-1",
                geo_lat: "60.007",
                geo_lon: "30.255",
                qc_geo: "0",
              },
            },
            {
              value: "г Санкт-Петербург, Невский пр-кт, д 1",
              unrestricted_value: "191186, г Санкт-Петербург, Невский пр-кт, д 1",
              data: {
                city: "Санкт-Петербург",
                street_with_type: "Невский пр-кт",
                house_type: "д",
                house: "1",
                geo_lat: "59.936",
                geo_lon: "30.312",
                qc_geo: "0",
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    ) as unknown as typeof fetch;

    const res = await suggestSiteAddress(
      { query: "Авиа", count: 5 },
      {
        apiKey: "test-token",
        fetchImpl: fetchMock,
        zones: [POLYGON_ZONE],
        city: "Санкт-Петербург",
        skipCache: true,
      },
    );

    expect(res.configured).toBe(true);
    expect(res.suggestions).toHaveLength(2);
    expect(res.suggestions[0]).toMatchObject({
      title: "Авиационная ул, д 10",
      subtitle: "Санкт-Петербург · Приморский р-н",
      lat: 60.007,
      lon: 30.255,
      fiasId: "fias-1",
    });
    expect(res.suggestions[0]?.zoneMatch?.inZone).toBe(true);
    expect(res.suggestions[0]?.zoneMatch?.zone?.id).toBe("z-poly");
    expect(res.suggestions[1]?.zoneMatch?.inZone).toBe(false);
    expect(res.suggestions[1]?.zoneMatch?.zone).toBeNull();
  });

  it("handles geolocate with DaData and degrades gracefully on HTTP errors", async () => {
    const okFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          suggestions: [
            {
              value: "г Санкт-Петербург, Комендантский пр-кт, д 25",
              data: {
                city: "Санкт-Петербург",
                street_with_type: "Комендантский пр-кт",
                house_type: "д",
                house: "25",
                geo_lat: "60.015",
                geo_lon: "30.248",
              },
            },
          ],
        }),
        { status: 200 },
      ),
    ) as unknown as typeof fetch;

    const res = await geolocateSiteAddress(
      { lat: 60.015, lon: 30.248 },
      { apiKey: "test-token", fetchImpl: okFetch, zones: [PRIMORSKY_CIRCLE_ZONE], skipCache: true },
    );
    expect(res.configured).toBe(true);
    expect(res.address?.title).toBe("Комендантский пр-кт, д 25");
    expect(res.zoneMatch.inZone).toBe(true);

    const errFetch = vi.fn(async () => new Response("rate limit", { status: 429 })) as unknown as typeof fetch;
    const degraded = await suggestSiteAddress(
      { query: "Авиа" },
      { apiKey: "test-token", fetchImpl: errFetch, zones: [PRIMORSKY_CIRCLE_ZONE], city: "Санкт-Петербург", skipCache: true },
    );
    expect(degraded).toEqual({ configured: true, degraded: true, suggestions: [] });
  });

  it("returns checked: false when active zones have no geometry", () => {
    const zm = matchZoneForCoords(60.006, 30.254, [ZONE_WITHOUT_GEOMETRY]);
    expect(zm).toEqual({ checked: false, inZone: null, zone: null });
  });

  it("builds public map config without exposing server MAPTILER_API_KEY", () => {
    const osm = buildPublicMapConfig("");
    expect(osm.provider).toBe("osm");
    expect(osm.tileUrl).toContain("tile.openstreetmap.org");

    const mt = buildPublicMapConfig("pub_key_domain_restricted");
    expect(mt.provider).toBe("maptiler");
    expect(mt.tileUrl).toContain("api.maptiler.com/maps/streets-v2");
  });
});
