/** Базовая карта курьера и гостя: схема OSM и спутник по ключу провайдера. */

export type MapStyle = "schema" | "satellite";
export type SatelliteProvider = "maptiler" | "yandex" | "none";

export const MAP_STYLE_KEY = "hlebno.map.style";
const STYLE_EVENT = "hlebno-map-style";

export type BasemapLayer = {
  url: string;
  attribution: string;
  maxZoom: number;
  subdomains?: string;
};

export type SatelliteSetup = {
  provider: SatelliteProvider;
  /** Короткое имя слоя в интерфейсе. */
  label: string;
  layers: BasemapLayer[];
  /** Почему спутник сейчас нельзя включить (нет ключа). */
  missingHint: string | null;
};

export const OSM_LAYER: BasemapLayer = {
  url: "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  maxZoom: 19,
  subdomains: "abc",
};

const NO_KEY_HINT =
  "Чтобы видеть дома на снимке, задайте ключ MapTiler (гибрид: спутник, подписи и дороги) или коммерческий ключ Яндекс Карт. Бесплатный тариф Яндекс Карт для слежения за курьером не используем. Слой Esri World Imagery по их условиям нельзя брать в коммерческое приложение без подписки ArcGIS Online.";

export function resolveSatelliteSetup(): SatelliteSetup {
  const prefer = (process.env.NEXT_PUBLIC_MAP_SATELLITE_PROVIDER ?? "").trim().toLowerCase();
  const maptiler = (process.env.NEXT_PUBLIC_MAPTILER_KEY ?? "").trim();
  const yandex = (process.env.NEXT_PUBLIC_YANDEX_MAPS_API_KEY ?? "").trim();

  const maptilerSetup = (): SatelliteSetup => ({
    provider: "maptiler",
    label: "MapTiler Hybrid",
    layers: [
      {
        url: `https://api.maptiler.com/maps/hybrid/{z}/{x}/{y}.jpg?key=${encodeURIComponent(maptiler)}`,
        attribution:
          '&copy; <a href="https://www.maptiler.com/copyright/">MapTiler</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        maxZoom: 20,
      },
    ],
    missingHint: null,
  });

  const yandexSetup = (): SatelliteSetup => ({
    provider: "yandex",
    label: "Яндекс Спутник",
    layers: [
      {
        url: `https://tiles.api-maps.yandex.ru/v1/tiles/?apikey=${encodeURIComponent(yandex)}&x={x}&y={y}&z={z}&l=sat,skl&lang=ru_RU`,
        attribution: '&copy; <a href="https://yandex.ru/legal/maps_termsofuse/">Яндекс</a>',
        maxZoom: 19,
      },
    ],
    missingHint: null,
  });

  if (prefer === "yandex") return yandex ? yandexSetup() : noneSetup();
  if (prefer === "maptiler") return maptiler ? maptilerSetup() : noneSetup();
  if (maptiler) return maptilerSetup();
  if (yandex) return yandexSetup();
  return noneSetup();
}

function noneSetup(): SatelliteSetup {
  return { provider: "none", label: "Спутник", layers: [], missingHint: NO_KEY_HINT };
}

export function readMapStyle(): MapStyle {
  if (typeof window === "undefined") return "schema";
  try {
    return window.localStorage.getItem(MAP_STYLE_KEY) === "satellite" ? "satellite" : "schema";
  } catch {
    return "schema";
  }
}

export function writeMapStyle(style: MapStyle) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(MAP_STYLE_KEY, style);
  } catch { /* доступ к storage может быть запрещён */ }
  window.dispatchEvent(new Event(STYLE_EVENT));
}

export function subscribeMapStyle(onChange: () => void) {
  if (typeof window === "undefined") return () => undefined;
  const onStorage = (e: StorageEvent) => {
    if (e.key === MAP_STYLE_KEY || e.key === null) onChange();
  };
  window.addEventListener(STYLE_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(STYLE_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

export function mapFootnote(style: MapStyle, sat: SatelliteSetup): string {
  if (style === "satellite" && sat.provider === "maptiler") {
    return "Спутник: MapTiler Hybrid (снимки, подписи и дороги). Точка курьера обновляется, только пока приложение на экране.";
  }
  if (style === "satellite" && sat.provider === "yandex") {
    return "Спутник: Яндекс (ключ из настроек, не бесплатный тариф слежения). Точка курьера обновляется, только пока приложение на экране.";
  }
  if (style === "satellite" && sat.missingHint) return sat.missingHint;
  return "Схема: своя карта (© OpenStreetMap, Protomaps). Переключатель «Спутник» запоминается на этом устройстве. Точка курьера обновляется, только пока приложение на экране.";
}
