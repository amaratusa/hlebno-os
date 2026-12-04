/** Геометрия зон и расстояния. Координаты храним как наши данные (не результат бесплатного геокодера Яндекса). */

export type LngLat = [number, number];

export type ZoneGeometry =
  | { type: "Polygon"; coordinates: LngLat[][] }
  | { type: "Circle"; center: LngLat; radiusMeters: number };

const EARTH_M = 6371000;

export function distanceMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const r1 = (a.lat * Math.PI) / 180;
  const r2 = (b.lat * Math.PI) / 180;
  const dLat = r2 - r1;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r1) * Math.cos(r2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Точка в кольце полигона (первый ring — внешний контур), луч вправо, координаты [lng, lat]. */
export function pointInRing(lat: number, lng: number, ring: LngLat[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    const intersect = yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi || Number.EPSILON) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function isZoneGeometry(v: unknown): v is ZoneGeometry {
  if (!v || typeof v !== "object") return false;
  const g = v as Record<string, unknown>;
  if (g.type === "Circle") {
    const c = g.center;
    return Array.isArray(c) && c.length === 2 && Number.isFinite(Number(c[0])) && Number.isFinite(Number(c[1])) && Number.isFinite(Number(g.radiusMeters)) && Number(g.radiusMeters) > 0;
  }
  if (g.type === "Polygon") {
    const coords = g.coordinates;
    if (!Array.isArray(coords) || !coords[0] || !Array.isArray(coords[0]) || (coords[0] as unknown[]).length < 3) return false;
    return (coords[0] as unknown[]).every((p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])));
  }
  return false;
}

export function pointInGeometry(lat: number, lng: number, geometry: ZoneGeometry): boolean {
  if (geometry.type === "Circle") {
    const [clng, clat] = geometry.center;
    return distanceMeters({ lat, lng }, { lat: clat, lng: clng }) <= geometry.radiusMeters;
  }
  const rings = geometry.coordinates;
  if (!rings[0] || !pointInRing(lat, lng, rings[0])) return false;
  // внутренние кольца — дыры
  for (let i = 1; i < rings.length; i++) {
    if (rings[i] && pointInRing(lat, lng, rings[i]!)) return false;
  }
  return true;
}

export function pickZoneForPoint<T extends { geometry: unknown; isActive?: boolean }>(lat: number, lng: number, zones: T[]): T | null {
  for (const z of zones) {
    if (z.isActive === false) continue;
    if (isZoneGeometry(z.geometry) && pointInGeometry(lat, lng, z.geometry)) return z;
  }
  return null;
}
