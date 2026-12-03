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
