import { z } from "zod";
import { db } from "@/server/db";
import { isZoneGeometry, pickZoneForPoint, type ZoneGeometry } from "@/lib/delivery/geo";

const DADATA_SUGGEST_URL = "https://suggestions.dadata.ru/suggestions/api/4_1/rs/suggest/address";
const DADATA_GEOLOCATE_URL = "https://suggestions.dadata.ru/suggestions/api/4_1/rs/geolocate/address";
const DADATA_TIMEOUT_MS = 3500;
const CACHE_TTL_MS = 60_000;
const CACHE_MAX_ENTRIES = 500;

/** Центр Приморского района Санкт-Петербурга по умолчанию. */
export const DEFAULT_MAP_CENTER: [number, number] = [60.006, 30.254];
export const DEFAULT_CITY = "Санкт-Петербург";
const SPB_KLADR_ID = "7800000000000";

export type PublicDeliveryZone = {
  id: string;
  name: string;
  priceKop: number;
  minOrderKop: number | null;
  freeFromKop: number | null;
  geometry: ZoneGeometry | null;
  isActive?: boolean;
};

export type ZoneMatch = {
  checked: boolean;
  inZone: boolean | null;
  zone: {
    id: string;
    name: string;
    priceKop: number;
    minOrderKop: number | null;
    freeFromKop: number | null;
  } | null;
};

export type PublicMapConfig = {
  provider: "osm" | "maptiler";
  tileUrl: string;
  attribution: string;
  maxZoom: number;
};

export type SiteAddressConfig = {
  dadataConfigured: boolean;
  city: string;
  center: [number, number];
  hasGeometryZones: boolean;
  zones: PublicDeliveryZone[];
  map: PublicMapConfig;
};

export type AddressSuggestion = {
  value: string;
  unrestrictedValue: string;
  title: string;
  subtitle: string;
  lat: number | null;
  lon: number | null;
  city: string | null;
  district: string | null;
  street: string | null;
  house: string | null;
  postalCode: string | null;
  fiasId: string | null;
  qcGeo: string | null;
  zoneMatch: ZoneMatch | null;
};

export type SuggestAddressResult = {
  configured: boolean;
  mode?: "unconfigured";
  degraded?: boolean;
  suggestions: AddressSuggestion[];
};

export type GeolocateAddressResult = {
  configured: boolean;
  degraded?: boolean;
  address: AddressSuggestion | null;
  zoneMatch: ZoneMatch;
};

export const suggestAddressSchema = z.object({
  query: z.string().trim().min(3, "Введите минимум 3 символа").max(200, "Слишком длинный запрос"),
  count: z.number().int().min(1).max(7).optional(),
});

export const geolocateAddressSchema = z.object({
  lat: z.number().finite().min(-90).max(90),
  lon: z.number().finite().min(-180).max(180),
});

type CacheEntry<T> = { value: T; expiresAt: number };
const suggestCache = new Map<string, CacheEntry<AddressSuggestion[]>>();
const geolocateCache = new Map<string, CacheEntry<AddressSuggestion | null>>();

export function clearAddressCache() {
  suggestCache.clear();
  geolocateCache.clear();
}

function cacheGet<T>(map: Map<string, CacheEntry<T>>, key: string): T | undefined {
  const hit = map.get(key);
  if (!hit) return undefined;
  if (Date.now() > hit.expiresAt) {
    map.delete(key);
    return undefined;
  }
  return hit.value;
}

function cacheSet<T>(map: Map<string, CacheEntry<T>>, key: string, value: T) {
  if (map.size >= CACHE_MAX_ENTRIES) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) map.delete(oldestKey);
  }
  map.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
}

function resolveDadataApiKey(override?: string): string {
  return (override !== undefined ? override : (process.env.DADATA_API_KEY ?? "")).trim();
}

/**
 * Безопасная конфигурация тайлов для публичного сайта.
 * Никогда не отдаём серверный MAPTILER_API_KEY в браузер — только отдельный публичный NEXT_PUBLIC_MAPTILER_KEY
 * с ограничением по домену в кабинете MapTiler, иначе стандартные тайлы OpenStreetMap.
 */
export function buildPublicMapConfig(publicMaptilerKeyOverride?: string): PublicMapConfig {
  const publicKey = (
    publicMaptilerKeyOverride !== undefined
      ? publicMaptilerKeyOverride
      : (process.env.NEXT_PUBLIC_MAPTILER_KEY ?? "")
  ).trim();

  if (publicKey) {
    return {
      provider: "maptiler",
      tileUrl: `https://api.maptiler.com/maps/streets-v2/{z}/{x}/{y}.png?key=${encodeURIComponent(publicKey)}`,
      attribution:
        '&copy; <a href="https://www.maptiler.com/copyright/">MapTiler</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      maxZoom: 20,
    };
  }

  return {
    provider: "osm",
    tileUrl: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    maxZoom: 19,
  };
}

function geometryCenter(geometry: ZoneGeometry): [number, number] | null {
  if (geometry.type === "Circle") {
    const [lng, lat] = geometry.center;
    if (Number.isFinite(lat) && Number.isFinite(lng)) return [lat, lng];
    return null;
  }
  const ring = geometry.coordinates[0];
  if (!ring || ring.length === 0) return null;
  let sumLat = 0;
  let sumLng = 0;
  let n = 0;
  for (const pt of ring) {
    const [lng, lat] = pt;
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      sumLat += lat;
      sumLng += lng;
      n++;
    }
  }
  return n > 0 ? [sumLat / n, sumLng / n] : null;
}

export async function loadPublicAddressContext(): Promise<{
  city: string;
  center: [number, number];
  zones: PublicDeliveryZone[];
  hasGeometryZones: boolean;
}> {
  const [rawZones, outlets] = await Promise.all([
    db.deliveryZone.findMany({
      where: { isActive: true },
      select: {
        id: true,
        name: true,
        priceKop: true,
        minOrderKop: true,
        freeFromKop: true,
        geometry: true,
        isActive: true,
      },
      orderBy: { name: "asc" },
    }),
    db.outlet.findMany({
      where: { status: "OPEN" },
      select: {
        city: true,
        lat: true,
        lng: true,
      },
      orderBy: { createdAt: "asc" },
    }),
  ]);

  const zones: PublicDeliveryZone[] = rawZones.map((z) => ({
    id: z.id,
    name: z.name,
    priceKop: Number(z.priceKop),
    minOrderKop: z.minOrderKop !== null ? Number(z.minOrderKop) : null,
    freeFromKop: z.freeFromKop !== null ? Number(z.freeFromKop) : null,
    geometry: isZoneGeometry(z.geometry) ? z.geometry : null,
    isActive: z.isActive,
  }));

  const hasGeometryZones = zones.some((z) => z.geometry !== null);
  const city = outlets.find((o) => o.city && o.city.trim())?.city.trim() || DEFAULT_CITY;

  let center: [number, number] = DEFAULT_MAP_CENTER;
  const outletWithCoords = outlets.find(
    (o) => typeof o.lat === "number" && Number.isFinite(o.lat) && typeof o.lng === "number" && Number.isFinite(o.lng),
  );
  if (outletWithCoords && outletWithCoords.lat != null && outletWithCoords.lng != null) {
    center = [outletWithCoords.lat, outletWithCoords.lng];
  } else {
    const zoneWithGeo = zones.find((z) => z.geometry !== null);
    const zCenter = zoneWithGeo?.geometry ? geometryCenter(zoneWithGeo.geometry) : null;
    if (zCenter) center = zCenter;
  }

  return { city, center, zones, hasGeometryZones };
}

export function matchZoneForCoords(
  lat: number,
  lon: number,
  zones: PublicDeliveryZone[],
): ZoneMatch {
  const geoZones = zones.filter((z) => z.isActive !== false && z.geometry !== null);
  if (geoZones.length === 0) {
    return { checked: false, inZone: null, zone: null };
  }
  const hit = pickZoneForPoint(lat, lon, geoZones);
  if (!hit) {
    return { checked: true, inZone: false, zone: null };
  }
  return {
    checked: true,
    inZone: true,
    zone: {
      id: hit.id,
      name: hit.name,
      priceKop: hit.priceKop,
      minOrderKop: hit.minOrderKop,
      freeFromKop: hit.freeFromKop,
    },
  };
}

export async function getSiteAddressConfig(): Promise<SiteAddressConfig> {
  const ctx = await loadPublicAddressContext();
  return {
    dadataConfigured: Boolean(resolveDadataApiKey()),
    city: ctx.city,
    center: ctx.center,
    hasGeometryZones: ctx.hasGeometryZones,
    zones: ctx.zones.map(({ isActive: _unused, ...rest }) => rest),
    map: buildPublicMapConfig(),
  };
}

type RawDadataSuggestion = {
  value?: unknown;
  unrestricted_value?: unknown;
  data?: Record<string, unknown> | null;
};

function strOrNull(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t ? t : null;
}

function numOrNull(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim()) {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

export function parseDadataSuggestion(
  raw: RawDadataSuggestion,
  zones: PublicDeliveryZone[],
): AddressSuggestion | null {
  const value = strOrNull(raw.value);
  if (!value) return null;
  const unrestrictedValue = strOrNull(raw.unrestricted_value) ?? value;
  const data = raw.data && typeof raw.data === "object" ? raw.data : {};

  const lat = numOrNull(data.geo_lat);
  const lon = numOrNull(data.geo_lon);
  const city = strOrNull(data.city_with_type) ?? strOrNull(data.city) ?? strOrNull(data.region_with_type);
  const district = strOrNull(data.city_district_with_type) ?? strOrNull(data.city_district);
  const street = strOrNull(data.street_with_type) ?? strOrNull(data.street);
  const houseParts = [
    strOrNull(data.house_type) && strOrNull(data.house)
      ? `${strOrNull(data.house_type)} ${strOrNull(data.house)}`
      : strOrNull(data.house),
    strOrNull(data.block_type) && strOrNull(data.block)
      ? `${strOrNull(data.block_type)} ${strOrNull(data.block)}`
      : strOrNull(data.block),
  ].filter(Boolean);
  const house = houseParts.length > 0 ? houseParts.join(" ") : null;

  const title = street ? (house ? `${street}, ${house}` : street) : value;
  const subtitleParts = [
    strOrNull(data.city) ?? strOrNull(data.region),
    district,
  ].filter((x): x is string => Boolean(x));
  const subtitle = subtitleParts.join(" · ");

  const zoneMatch = lat !== null && lon !== null ? matchZoneForCoords(lat, lon, zones) : null;

  return {
    value,
    unrestrictedValue,
    title,
    subtitle,
    lat,
    lon,
    city,
    district,
    street,
    house,
    postalCode: strOrNull(data.postal_code),
    fiasId: strOrNull(data.fias_id),
    qcGeo: data.qc_geo !== undefined && data.qc_geo !== null ? String(data.qc_geo) : null,
    zoneMatch,
  };
}

export type AddressSuggestDeps = {
  apiKey?: string;
  fetchImpl?: typeof fetch;
  zones?: PublicDeliveryZone[];
  city?: string;
  skipCache?: boolean;
};

function isSpb(city: string): boolean {
  const norm = city.toLowerCase().replace(/ё/g, "е");
  return norm.includes("санкт-петербург") || norm === "спб";
}

export async function suggestSiteAddress(
  rawInput: unknown,
  deps: AddressSuggestDeps = {},
): Promise<SuggestAddressResult> {
  const parsed = suggestAddressSchema.parse(rawInput);
  const count = parsed.count ?? 6;
  const apiKey = resolveDadataApiKey(deps.apiKey);

  if (!apiKey) {
    return { configured: false, mode: "unconfigured", suggestions: [] };
  }

  let zones = deps.zones;
  let city = deps.city;
  if (!zones || !city) {
    const ctx = await loadPublicAddressContext();
    zones = zones ?? ctx.zones;
    city = city ?? ctx.city;
  }

  const cacheKey = `${city.toLowerCase()}|${count}|${parsed.query.toLowerCase()}`;
  if (!deps.skipCache) {
    const cached = cacheGet(suggestCache, cacheKey);
    if (cached) {
      return { configured: true, suggestions: cached };
    }
  }

  const locations = isSpb(city) ? [{ kladr_id: SPB_KLADR_ID }] : [{ city }];
  const body = {
    query: parsed.query,
    count,
    locations,
    locations_boost: locations,
  };

  const fetchFn = deps.fetchImpl ?? fetch;
  try {
    const res = await fetchFn(DADATA_SUGGEST_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: `Token ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(DADATA_TIMEOUT_MS),
    });

    if (!res.ok) {
      console.error(`[address-suggest] DaData HTTP ${res.status}`);
      return { configured: true, degraded: true, suggestions: [] };
    }

    const json = (await res.json()) as { suggestions?: RawDadataSuggestion[] };
    const list = Array.isArray(json.suggestions) ? json.suggestions : [];
    const suggestions = list
      .map((item) => parseDadataSuggestion(item, zones!))
      .filter((x): x is AddressSuggestion => x !== null);

    if (!deps.skipCache) {
      cacheSet(suggestCache, cacheKey, suggestions);
    }
    return { configured: true, suggestions };
  } catch (err) {
    const msg = err instanceof Error ? err.name : "unknown";
    console.error(`[address-suggest] DaData request failed (${msg})`);
    return { configured: true, degraded: true, suggestions: [] };
  }
}

export async function geolocateSiteAddress(
  rawInput: unknown,
  deps: AddressSuggestDeps = {},
): Promise<GeolocateAddressResult> {
  const parsed = geolocateAddressSchema.parse(rawInput);
  let zones = deps.zones;
  if (!zones) {
    const ctx = await loadPublicAddressContext();
    zones = ctx.zones;
  }

  const zoneMatch = matchZoneForCoords(parsed.lat, parsed.lon, zones);
  const apiKey = resolveDadataApiKey(deps.apiKey);

  if (!apiKey) {
    return { configured: false, address: null, zoneMatch };
  }

  const cacheKey = `${parsed.lat.toFixed(5)},${parsed.lon.toFixed(5)}`;
  if (!deps.skipCache) {
    const cached = cacheGet(geolocateCache, cacheKey);
    if (cached !== undefined) {
      return { configured: true, address: cached, zoneMatch };
    }
  }

  const fetchFn = deps.fetchImpl ?? fetch;
  try {
    const res = await fetchFn(DADATA_GEOLOCATE_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: `Token ${apiKey}`,
      },
      body: JSON.stringify({
        lat: parsed.lat,
        lon: parsed.lon,
        count: 1,
        radius_meters: 100,
      }),
      signal: AbortSignal.timeout(DADATA_TIMEOUT_MS),
    });

    if (!res.ok) {
      console.error(`[address-geolocate] DaData HTTP ${res.status}`);
      return { configured: true, degraded: true, address: null, zoneMatch };
    }

    const json = (await res.json()) as { suggestions?: RawDadataSuggestion[] };
    const first = Array.isArray(json.suggestions) ? json.suggestions[0] : undefined;
    const address = first ? parseDadataSuggestion(first, zones) : null;

    if (!deps.skipCache) {
      cacheSet(geolocateCache, cacheKey, address);
    }
    return { configured: true, address, zoneMatch };
  } catch (err) {
    const msg = err instanceof Error ? err.name : "unknown";
    console.error(`[address-geolocate] DaData request failed (${msg})`);
    return { configured: true, degraded: true, address: null, zoneMatch };
  }
}
