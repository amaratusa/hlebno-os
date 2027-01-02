"use client";

import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { ZoneGeometry } from "@/lib/delivery/geo";
import {
  mapFootnote,
  readMapStyle,
  resolveSatelliteSetup,
  subscribeMapStyle,
  writeMapStyle,
  type MapStyle,
} from "@/lib/delivery/map-style";
import {
  buildLadnoOsStyle,
  buildSatelliteStyle,
  circleToPolygon,
} from "@/lib/delivery/ladno-map-style";

export interface MapPoint { lat: number; lng: number; label?: string; kind?: "outlet" | "guest" | "courier" }

let pmtilesProtocolReady = false;

function useMapStyle(): MapStyle {
  return useSyncExternalStore(subscribeMapStyle, readMapStyle, () => "schema");
}

function pointColor(kind?: MapPoint["kind"]): string {
  if (kind === "courier") return "#C34D25";
  if (kind === "outlet") return "#1A1715";
  return "#8B5E3C";
}

function createPointMarkerEl(p: MapPoint): HTMLDivElement {
  const wrap = document.createElement("div");
  wrap.className = "flex flex-col items-center";
  const dot = document.createElement("div");
  const isCourier = p.kind === "courier";
  dot.style.width = isCourier ? "16px" : "14px";
  dot.style.height = isCourier ? "16px" : "14px";
  dot.style.borderRadius = "9999px";
  dot.style.background = pointColor(p.kind);
  dot.style.border = "2.5px solid #F7F4EE";
  dot.style.boxShadow = "0 2px 6px rgba(26,23,21,0.35)";
  wrap.appendChild(dot);
  if (p.label) {
    const tag = document.createElement("span");
    tag.textContent = p.label;
    tag.style.marginTop = "3px";
    tag.style.padding = "1px 6px";
    tag.style.borderRadius = "6px";
    tag.style.background = "rgba(247,244,238,0.92)";
    tag.style.color = "#1A1715";
    tag.style.fontSize = "10px";
    tag.style.fontWeight = "600";
    tag.style.lineHeight = "1.3";
    tag.style.whiteSpace = "nowrap";
    tag.style.border = "1px solid rgba(26,23,21,0.14)";
    tag.style.boxShadow = "0 1px 3px rgba(26,23,21,0.15)";
    wrap.appendChild(tag);
  }
  return wrap;
}

/**
 * Карта маршрута и зон: своя векторная карта MapLibre GL + PMTiles (OpenStreetMap)
 * в светлой палитре ладно. OS или спутник (MapTiler / Яндекс по ключу).
 * Не использует бесплатный JS API Яндекс Карт и не использует Esri.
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
  const style = useMapStyle();
  const sat = useMemo(() => resolveSatelliteSetup(), []);

  const pointsKey = JSON.stringify(points);
  const routeKey = JSON.stringify(route ?? null);
  const geometryKey = JSON.stringify(geometry ?? null);
  const activeStyleMode: MapStyle = style === "satellite" && sat.layers.length > 0 ? "satellite" : "schema";

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let cancelled = false;
    let map: import("maplibre-gl").Map | null = null;
    const markers: import("maplibre-gl").Marker[] = [];

    void (async () => {
      const [maplibregl, pmtilesMod] = await Promise.all([
        import("maplibre-gl"),
        import("pmtiles"),
      ]);
      await import("maplibre-gl/dist/maplibre-gl.css");
      if (cancelled || !ref.current) return;

      maplibregl.setWorkerUrl("/maplibre-gl-worker.js");
      if (!pmtilesProtocolReady) {
        const protocol = new pmtilesMod.Protocol();
        maplibregl.addProtocol("pmtiles", protocol.tile);
        pmtilesProtocolReady = true;
      }

      const defaultCenter: [number, number] = points[0]
        ? [points[0].lng, points[0].lat]
        : geometry && geometry.type === "Circle"
          ? [geometry.center[0], geometry.center[1]]
          : [30.270934, 60.020125];

      const mapStyle = activeStyleMode === "satellite" ? buildSatelliteStyle(sat) : buildLadnoOsStyle();

      map = new maplibregl.Map({
        container: ref.current,
        style: mapStyle,
        center: defaultCenter,
        zoom: 14.5,
        attributionControl: { compact: true },
      });
      map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-left");

      const boundsCoords: [number, number][] = [];
      for (const p of points) {
        boundsCoords.push([p.lng, p.lat]);
        const marker = new maplibregl.Marker({ element: createPointMarkerEl(p), anchor: "top" })
          .setLngLat([p.lng, p.lat])
          .addTo(map);
        markers.push(marker);
      }

      const addOverlays = () => {
        if (!map || cancelled) return;

        if (route && route.length >= 2) {
          const coords = route.map((p) => [p.lng, p.lat] as [number, number]);
          for (const c of coords) boundsCoords.push(c);
          if (!map.getSource("os-route")) {
            map.addSource("os-route", {
              type: "geojson",
              data: {
                type: "Feature",
                properties: {},
                geometry: { type: "LineString", coordinates: coords },
              },
            });
            map.addLayer({
              id: "os-route-line",
              type: "line",
              source: "os-route",
              layout: { "line-cap": "round", "line-join": "round" },
              paint: { "line-color": "#C34D25", "line-width": 4, "line-opacity": 0.9 },
            });
          }
        }

        if (geometry) {
          const polyCoords =
            geometry.type === "Circle"
              ? circleToPolygon(geometry.center[0], geometry.center[1], geometry.radiusMeters, 64)
              : geometry.coordinates;
          for (const ring of polyCoords) {
            for (const c of ring) boundsCoords.push([c[0], c[1]]);
          }
          if (!map.getSource("os-zone")) {
            map.addSource("os-zone", {
              type: "geojson",
              data: {
                type: "Feature",
                properties: {},
                geometry: { type: "Polygon", coordinates: polyCoords },
              },
            });
            map.addLayer({
              id: "os-zone-fill",
              type: "fill",
              source: "os-zone",
              paint: { "fill-color": "#C34D25", "fill-opacity": 0.14 },
            });
            map.addLayer({
              id: "os-zone-line",
              type: "line",
              source: "os-zone",
              paint: { "line-color": "#C34D25", "line-width": 2, "line-opacity": 0.85 },
            });
          }
        }

        if (boundsCoords.length >= 2) {
          const b = new maplibregl.LngLatBounds(boundsCoords[0], boundsCoords[0]);
          for (let i = 1; i < boundsCoords.length; i++) b.extend(boundsCoords[i]);
          map.fitBounds(b, { padding: 36, maxZoom: 16, duration: 0 });
        }
      };

      if (map.isStyleLoaded()) addOverlays();
      else map.once("load", addOverlays);

      if (onClick) {
        map.on("click", (e) => onClick(e.lngLat.lat, e.lngLat.lng));
      }
    })();

    return () => {
      cancelled = true;
      for (const m of markers) m.remove();
      map?.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pointsKey, routeKey, geometryKey, activeStyleMode, onClick, sat]);

  const satelliteReady = sat.provider !== "none";
  const showHint = style === "satellite" && !satelliteReady;

  return (
    <div className={className ?? "relative overflow-hidden rounded-xl border"}>
      <div ref={ref} className="h-full min-h-[180px] w-full bg-[#F7F4EE]" />
      <div className="absolute left-2 top-2 z-10 flex overflow-hidden rounded-md bg-background/90 text-[11px] font-medium shadow">
        <button type="button" className={`px-2 py-1 ${style === "schema" ? "bg-foreground text-background" : "text-foreground"}`} onClick={() => writeMapStyle("schema")}>Схема</button>
        <button type="button" className={`px-2 py-1 ${style === "satellite" ? "bg-foreground text-background" : "text-foreground"}`} onClick={() => writeMapStyle("satellite")}>Спутник</button>
      </div>
      <div className="pointer-events-none absolute right-2 top-2 z-10 rounded-md bg-background/90 px-2 py-1 text-[11px] font-medium shadow">своя карта</div>
      {showHint && (
        <div className="absolute inset-x-2 bottom-8 z-10 rounded-md bg-background/95 p-2 text-[11px] leading-snug shadow">
          {sat.missingHint}
        </div>
      )}
    </div>
  );
}

export function MapCaption() {
  const style = useMapStyle();
  return <p className="mt-1 text-[11px] text-muted-foreground">{mapFootnote(style, resolveSatelliteSetup())}</p>;
}

export { mapFootnote };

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
