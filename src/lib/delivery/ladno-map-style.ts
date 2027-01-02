import { layers, namedFlavor } from "@protomaps/basemaps";
import type { StyleSpecification } from "maplibre-gl";
import type { SatelliteSetup } from "./map-style";

export const LADNO_MAP_BASE_URL = "https://ladno-maps.motezz6801.workers.dev";
export const LADNO_PMTILES_URL = `${LADNO_MAP_BASE_URL}/lo.pmtiles`;
export const LADNO_MAP_ATTRIBUTION =
  '<a href="https://protomaps.com" target="_blank" rel="noopener">Protomaps</a> &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';

// Светлая палитра ладно. OS: молоко #F7F4EE, графит #1A1715, терракота #C34D25 только акцентом (маркеры/зоны/маршрут).
const ladnoLightFlavor = {
  ...namedFlavor("light"),
  background: "#F7F4EE",
  earth: "#F7F4EE",
  park_a: "#E9E5D8",
  park_b: "#E3DFD0",
  wood_a: "#E4E1D3",
  wood_b: "#DDD9C9",
  scrub_a: "#E7E3D6",
  scrub_b: "#E1DDD0",
  pedestrian: "#EFECE4",
  industrial: "#EFEAE1",
  school: "#F0EBE2",
  hospital: "#F3ECE6",
  zoo: "#E6E2D5",
  military: "#ECE6DC",
  aerodrome: "#EFEAE1",
  runway: "#DDD6CA",
  beach: "#EFE6D5",
  sand: "#EFE6D5",
  glacier: "#F7F4EE",
  water: "#D7E3E8",
  buildings: "#EAE3D8",
  pier: "#EFECE4",
  other: "#FFFFFF",
  minor_service: "#FDFCFA",
  minor_a: "#FFFFFF",
  minor_b: "#FDFBF8",
  link: "#FFFFFF",
  major: "#FFFFFF",
  highway: "#FFF9F2",
  railway: "#C7BFB2",
  minor_service_casing: "#E2DBD0",
  minor_casing: "#DFD7CB",
  link_casing: "#D8CFC2",
  major_casing_late: "#D1C7B8",
  highway_casing_late: "#C4B7A5",
  major_casing_early: "#D1C7B8",
  highway_casing_early: "#C4B7A5",
  tunnel_other_casing: "#DDD5C9",
  tunnel_minor_casing: "#DDD5C9",
  tunnel_link_casing: "#D5CCB9",
  tunnel_major_casing: "#CFC5B5",
  tunnel_highway_casing: "#C5B9A7",
  tunnel_other: "#F5F1EA",
  tunnel_minor: "#F5F1EA",
  tunnel_link: "#F5F1EA",
  tunnel_major: "#F5F1EA",
  tunnel_highway: "#F5F1EA",
  bridges_other_casing: "#D8CFC2",
  bridges_minor_casing: "#D8CFC2",
  bridges_link_casing: "#D1C7B8",
  bridges_major_casing: "#C8BDAE",
  bridges_highway_casing: "#BDB1A0",
  bridges_other: "#FFFFFF",
  bridges_minor: "#FFFFFF",
  bridges_link: "#FFFFFF",
  bridges_major: "#FFFFFF",
  bridges_highway: "#FFF9F2",
  boundaries: "#B4A999",
  roads_label_minor: "#4E4741",
  roads_label_minor_halo: "#F7F4EE",
  roads_label_major: "#1A1715",
  roads_label_major_halo: "#F7F4EE",
  ocean_label: "#5F7883",
  subplace_label: "#3F3934",
  subplace_label_halo: "#F7F4EE",
  city_label: "#1A1715",
  city_label_halo: "#F7F4EE",
  state_label: "#5C544D",
  state_label_halo: "#F7F4EE",
  country_label: "#3F3934",
  address_label: "#665E57",
  address_label_halo: "#F7F4EE",
};

export function buildLadnoOsStyle(): StyleSpecification {
  const baseLayers = layers("protomaps", ladnoLightFlavor, { lang: "ru" });
  return {
    version: 8,
    glyphs: `${LADNO_MAP_BASE_URL}/fonts/{fontstack}/{range}.pbf`,
    sprite: `${LADNO_MAP_BASE_URL}/sprites/v4/light`,
    sources: {
      protomaps: {
        type: "vector",
        url: `pmtiles://${LADNO_PMTILES_URL}`,
        attribution: LADNO_MAP_ATTRIBUTION,
      },
    },
    layers: baseLayers as StyleSpecification["layers"],
  };
}

export function buildSatelliteStyle(sat: SatelliteSetup): StyleSpecification {
  const sources: StyleSpecification["sources"] = {};
  const styleLayers: StyleSpecification["layers"] = [];
  sat.layers.forEach((layer, idx) => {
    const id = `sat-${idx}`;
    const tiles = layer.subdomains
      ? layer.subdomains.split("").map((s) => layer.url.replace("{s}", s))
      : [layer.url];
    sources[id] = {
      type: "raster",
      tiles,
      tileSize: 256,
      maxzoom: layer.maxZoom,
      attribution: layer.attribution,
    };
    styleLayers.push({ id, type: "raster", source: id });
  });
  return { version: 8, sources, layers: styleLayers };
}

export function circleToPolygon(lon: number, lat: number, radiusMeters: number, steps = 64): [number, number][][] {
  const coords: [number, number][] = [];
  const latRad = (lat * Math.PI) / 180;
  const dLat = radiusMeters / 111320;
  const dLon = radiusMeters / (111320 * Math.max(0.1, Math.cos(latRad)));
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    coords.push([lon + dLon * Math.cos(a), lat + dLat * Math.sin(a)]);
  }
  return [coords];
}
