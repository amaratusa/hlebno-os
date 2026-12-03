"use client";

import { useEffect, useRef } from "react";
import type { ZoneGeometry } from "@/lib/delivery/geo";

export interface MapPoint { lat: number; lng: number; label?: string; kind?: "outlet" | "guest" | "courier" }

/**
 * Карта на OpenStreetMap с явной подписью «демо-карта».
 * Не использует JS API Яндекс Карт и не ведёт мониторинг на их бесплатном тарифе.
 */
export function DemoMap({
  points = [], route, geometry, className, onClick,
}: {
  points?: MapPoint[];
  route?: { lat: number; lng: number }[] | null;
  geometry?: ZoneGeometry | null;
  className?: string;
  onClick?: (lat: number, lng: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const pointsKey = JSON.stringify(points);
  const routeKey = JSON.stringify(route ?? null);
  const geometryKey = JSON.stringify(geometry ?? null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let cancelled = false;
    let map: import("leaflet").Map | null = null;
    let onMapClick: ((e: { latlng: { lat: number; lng: number } }) => void) | null = null;

    void (async () => {
      const L = await import("leaflet");
      await import("leaflet/dist/leaflet.css");
      if (cancelled || !ref.current) return;
      const center = points[0] ?? (geometry && geometry.type === "Circle" ? { lat: geometry.center[1], lng: geometry.center[0] } : { lat: 59.94, lng: 30.31 });
      map = L.map(ref.current, { zoomControl: true, attributionControl: true }).setView([center.lat, center.lng], 13);
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        maxZoom: 19,
      }).addTo(map);
      const color = (kind?: string) => (kind === "courier" ? "#1d4ed8" : kind === "outlet" ? "#4d7c0f" : "#b45309");
      const group: import("leaflet").Layer[] = [];
      for (const p of points) {
        group.push(L.circleMarker([p.lat, p.lng], { radius: p.kind === "courier" ? 8 : 7, color: color(p.kind), fillColor: color(p.kind), fillOpacity: 0.9, weight: 2 }).bindTooltip(p.label ?? ""));
      }
      if (route && route.length >= 2) {
        group.push(L.polyline(route.map((p) => [p.lat, p.lng] as [number, number]), { color: "#1d4ed8", weight: 4, opacity: 0.75 }));
      }
      if (geometry?.type === "Circle") {
        group.push(L.circle([geometry.center[1], geometry.center[0]], { radius: geometry.radiusMeters, color: "#4d7c0f", fillOpacity: 0.12 }));
      }
      if (geometry?.type === "Polygon") {
        const rings = geometry.coordinates.map((ring) => ring.map((c) => [c[1], c[0]] as [number, number]));
        group.push(L.polygon(rings, { color: "#4d7c0f", fillOpacity: 0.12 }));
      }
      for (const layer of group) layer.addTo(map);
      if (group.length) {
        const b = L.featureGroup(group as never).getBounds();
        if (b.isValid()) map.fitBounds(b.pad(0.2));
      }
      if (onClick) {
        onMapClick = (e) => onClick(e.latlng.lat, e.latlng.lng);
        map.on("click", onMapClick);
      }
    })();

    return () => {
      cancelled = true;
      if (map && onMapClick) map.off("click", onMapClick);
      map?.remove();
    };
  }, [pointsKey, routeKey, geometryKey, onClick, points, route, geometry]);

  return (
    <div className={className ?? "relative overflow-hidden rounded-xl border"}>
      <div ref={ref} className="h-full min-h-[220px] w-full" />
      <div className="pointer-events-none absolute right-2 top-2 rounded-md bg-background/90 px-2 py-1 text-[11px] font-medium shadow">демо-карта</div>
    </div>
  );
}

/** Строит маршрут через публичный OSRM (только демо). При ошибке — прямая линия. */
export async function demoRoute(from: { lat: number; lng: number }, to: { lat: number; lng: number }): Promise<{ lat: number; lng: number }[]> {
  const url = `https://router.project-osrm.org/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson`;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error("osrm");
    const data = await res.json() as { routes?: { geometry?: { coordinates?: [number, number][] } }[] };
    const coords = data.routes?.[0]?.geometry?.coordinates;
    if (!coords?.length) throw new Error("empty");
    return coords.map(([lng, lat]) => ({ lat, lng }));
  } catch {
    return [from, to];
  }
}
