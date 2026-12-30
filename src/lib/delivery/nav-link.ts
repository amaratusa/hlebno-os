/** Глубокие ссылки в Яндекс Навигатор и запасной веб-маршрут. Без ключа JS API Карт и без слежения на бесплатном тарифе. */

export function yandexNavigatorUrl(dest: { lat: number; lng: number }): string {
  const lat = dest.lat.toFixed(6);
  const lng = dest.lng.toFixed(6);
  return `yandexnavi://build_route_on_map?lat_to=${lat}&lon_to=${lng}`;
}

/** Запасная ссылка, если приложение Навигатора не установлено. */
export function yandexMapsRouteUrl(dest: { lat: number; lng: number }): string {
  const lat = dest.lat.toFixed(6);
  const lng = dest.lng.toFixed(6);
  return `https://yandex.ru/maps/?rtext=~${lat},${lng}&rtt=auto`;
}

export function newTrackingToken(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Выбор навигатора курьером: «Построить маршрут» открывает список карт, выбор запоминается на устройстве.
 * Все ссылки ведут к координатам адреса доставки; старт — текущее положение курьера (его определяет само приложение карт).
 */
export type NavigatorId = "yandex_maps" | "yandex_navi" | "dgis" | "google" | "apple" | "organic";

export type NavigatorOption = {
  id: NavigatorId;
  label: string;
  hint: string;
  /** Ссылка открывает приложение по своей схеме (не https): если приложения нет, браузер ничего не откроет. */
  appScheme: boolean;
};

export const NAVIGATOR_OPTIONS: NavigatorOption[] = [
  { id: "yandex_maps", label: "Яндекс Карты", hint: "Приложение или сайт, маршрут на машине", appScheme: false },
  { id: "yandex_navi", label: "Яндекс Навигатор", hint: "Приложение, маршрут от текущего положения", appScheme: true },
  { id: "dgis", label: "2ГИС", hint: "Приложение или сайт, маршрут на машине", appScheme: false },
  { id: "google", label: "Google Maps", hint: "Приложение или сайт", appScheme: false },
  { id: "apple", label: "Apple Maps", hint: "iPhone, iPad и Mac", appScheme: false },
  { id: "organic", label: "Organic Maps (OSM)", hint: "Офлайн-карты OpenStreetMap", appScheme: false },
];

export const NAVIGATOR_STORAGE_KEY = "ladno.courier.navigator";

export function isNavigatorId(v: unknown): v is NavigatorId {
  return typeof v === "string" && NAVIGATOR_OPTIONS.some((o) => o.id === v);
}

export function navigatorLabel(id: NavigatorId): string {
  return NAVIGATOR_OPTIONS.find((o) => o.id === id)?.label ?? id;
}

type Point = { lat: number; lng: number };

function validPoint(p: Point | null | undefined): p is Point {
  return !!p && Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180;
}

/**
 * Ссылка на маршрут до точки dest.
 * origin — известное положение курьера: нужно только Organic Maps, где маршрут по ссылке строится лишь между двумя заданными точками.
 * mobile — телефон: для 2ГИС открываем приложение напрямую (dgis://), на компьютере — сайт 2ГИС.
 */
export function navigatorRouteUrl(id: NavigatorId, dest: Point, opts: { origin?: Point | null; mobile?: boolean; label?: string | null } = {}): string {
  const lat = dest.lat.toFixed(6);
  const lng = dest.lng.toFixed(6);
  switch (id) {
    case "yandex_maps":
      // Пустая точка старта перед «~» — маршрут от текущего положения.
      return `https://yandex.ru/maps/?rtext=~${lat},${lng}&rtt=auto`;
    case "yandex_navi":
      return `yandexnavi://build_route_on_map?lat_to=${lat}&lon_to=${lng}`;
    case "dgis":
      // 2ГИС: порядок «долгота,широта». Без from — от текущего положения.
      if (opts.mobile) return `dgis://2gis.ru/routeSearch/rsType/car/to/${lng},${lat}`;
      return `https://2gis.ru/directions/points/${encodeURIComponent(`|${lng},${lat}`)}`;
    case "google":
      return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`;
    case "apple":
      return `https://maps.apple.com/directions?destination=${lat},${lng}&mode=driving`;
    case "organic": {
      const name = encodeURIComponent(opts.label?.trim() || "Адрес доставки");
      if (validPoint(opts.origin)) {
        return `https://omaps.app/route?sll=${opts.origin.lat.toFixed(6)},${opts.origin.lng.toFixed(6)}&saddr=${encodeURIComponent("Курьер")}&dll=${lat},${lng}&daddr=${name}&type=vehicle`;
      }
      // Положение курьера неизвестно: открываем точку адреса, маршрут от текущего места строится в приложении.
      return `https://omaps.app/map?v=1&ll=${lat},${lng}&n=${name}`;
    }
  }
}
