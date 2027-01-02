import { describe, expect, it } from "vitest";
import { NAVIGATOR_OPTIONS, isNavigatorId, navigatorRouteUrl, yandexNavigatorUrl } from "@/lib/delivery/nav-link";

const dest = { lat: 60.020125, lng: 30.270934 };

describe("ссылки навигаторов для курьера", () => {
  it("содержит шесть навигаторов", () => {
    expect(NAVIGATOR_OPTIONS.map((o) => o.id)).toEqual(["yandex_maps", "yandex_navi", "dgis", "google", "apple", "organic"]);
  });

  it("Яндекс Карты: маршрут от текущего положения (пустой старт)", () => {
    expect(navigatorRouteUrl("yandex_maps", dest)).toBe("https://yandex.ru/maps/?rtext=~60.020125,30.270934&rtt=auto");
  });

  it("Яндекс Навигатор: только конечная точка", () => {
    expect(navigatorRouteUrl("yandex_navi", dest)).toBe("yandexnavi://build_route_on_map?lat_to=60.020125&lon_to=30.270934");
    expect(yandexNavigatorUrl(dest)).toBe(navigatorRouteUrl("yandex_navi", dest));
  });

  it("2ГИС: долгота,широта; на телефоне приложение, на компьютере сайт", () => {
    expect(navigatorRouteUrl("dgis", dest, { mobile: true })).toBe("dgis://2gis.ru/routeSearch/rsType/car/to/30.270934,60.020125");
    expect(navigatorRouteUrl("dgis", dest)).toBe("https://2gis.ru/directions/points/%7C30.270934%2C60.020125");
  });

  it("Google Maps", () => {
    expect(navigatorRouteUrl("google", dest)).toBe("https://www.google.com/maps/dir/?api=1&destination=60.020125,30.270934&travelmode=driving");
  });

  it("Apple Maps", () => {
    expect(navigatorRouteUrl("apple", dest)).toBe("https://maps.apple.com/directions?destination=60.020125,30.270934&mode=driving");
  });

  it("Organic Maps: маршрут от известного положения курьера, иначе точка адреса", () => {
    expect(navigatorRouteUrl("organic", dest, { origin: { lat: 59.95, lng: 30.3 }, label: "ул. Тест, 1" })).toBe(
      "https://omaps.app/route?sll=59.950000,30.300000&saddr=%D0%9A%D1%83%D1%80%D1%8C%D0%B5%D1%80&dll=60.020125,30.270934&daddr=%D1%83%D0%BB.%20%D0%A2%D0%B5%D1%81%D1%82%2C%201&type=vehicle",
    );
    expect(navigatorRouteUrl("organic", dest, { origin: null })).toBe(
      "https://omaps.app/map?v=1&ll=60.020125,30.270934&n=%D0%90%D0%B4%D1%80%D0%B5%D1%81%20%D0%B4%D0%BE%D1%81%D1%82%D0%B0%D0%B2%D0%BA%D0%B8",
    );
  });

  it("проверка сохранённого выбора", () => {
    expect(isNavigatorId("dgis")).toBe(true);
    expect(isNavigatorId("yandex")).toBe(false);
    expect(isNavigatorId(null)).toBe(false);
  });
});
