import { describe, expect, it } from "vitest";
import { buildSlides, displaySettingsSchema, displaySuggestion, DEFAULT_DISPLAY_SETTINGS, isPlaceholderUrl, normalizeScore, qrLinkSchema, type ProductSlide, type QrLink } from "@/lib/pos/display-content";
import { parseDisplayMsg } from "@/lib/pos/display";
import { coPurchaseStats, type ProductLite } from "@/lib/pos/insights";

const prod = (n: number): ProductSlide => ({ slide: "product", id: `p${n}`, tag: n % 2 ? "hit" : "new", name: `Товар ${n}`, group: null, priceKop: 10000, unit: "шт", color: null, photoId: null });
const link = (n: number): QrLink => ({ id: `q${n}`, kind: "social", label: `QR ${n}`, caption: "", url: `https://t.example.org/${n}`, corner: false });

describe("слайды экрана покупателя", () => {
  it("QR чередуются с товарами и все попадают в показ", () => {
    const s = buildSlides([1, 2, 3, 4, 5, 6].map(prod), [link(1), link(2)]);
    expect(s.filter((x) => x.slide === "qr")).toHaveLength(2);
    expect(s.filter((x) => x.slide === "product")).toHaveLength(6);
    expect(s[0].slide).toBe("product");
    expect(s[3].slide).toBe("qr");
  });
  it("без товаров — только QR, без QR — только товары", () => {
    expect(buildSlides([], [link(1)]).map((x) => x.slide)).toEqual(["qr"]);
    expect(buildSlides([prod(1)], []).map((x) => x.slide)).toEqual(["product"]);
  });
  it("заглушка example.com помечается, настоящий домен — нет", () => {
    expect(isPlaceholderUrl("https://example.com/x")).toBe(true);
    expect(isPlaceholderUrl("https://sub.example.com/x")).toBe(true);
    expect(isPlaceholderUrl("https://notexample.com/x")).toBe(false);
    expect(DEFAULT_DISPLAY_SETTINGS.qrLinks.every((l) => isPlaceholderUrl(l.url))).toBe(true);
  });
  it("ссылки: только http(s), настройки в границах", () => {
    expect(qrLinkSchema.safeParse({ ...link(1), url: "javascript:alert(1)" }).success).toBe(false);
    expect(qrLinkSchema.safeParse({ ...link(1), url: "ftp://x.y" }).success).toBe(false);
    expect(displaySettingsSchema.safeParse({ ...DEFAULT_DISPLAY_SETTINGS, ratingScale: 4 }).success).toBe(false);
    expect(displaySettingsSchema.safeParse({ ...DEFAULT_DISPLAY_SETTINGS, slideSeconds: 1 }).success).toBe(false);
    expect(displaySettingsSchema.safeParse(DEFAULT_DISPLAY_SETTINGS).success).toBe(true);
  });
});

describe("подсказка к чеку на экране покупателя", () => {
  const products: ProductLite[] = [
    { id: "coffee", name: "Капучино", groupId: "d", groupName: "Напитки", priceKop: 25000 },
    { id: "croissant", name: "Круассан", groupId: "b", groupName: "Выпечка", priceKop: 19000 },
    { id: "c300", name: "Латте 300 мл", groupId: "d", groupName: "Напитки", priceKop: 25000 },
    { id: "c400", name: "Латте 400 мл", groupId: "d", groupName: "Напитки", priceKop: 30000 },
  ];
  const sales = Array.from({ length: 6 }, () => ({ productIds: ["coffee", "croissant"], soldAt: new Date(), totalKop: 44000 }));
  const stats = coPurchaseStats(sales);
  it("к кофе предлагает круассан с ценой и названием товара из чека", () => {
    expect(displaySuggestion(["coffee"], stats, products)).toEqual({ eyebrow: "К «Капучино» подойдёт", name: "Круассан", priceKop: 19000 });
  });
  it("тот же объём побольше — приоритетнее", () => {
    expect(displaySuggestion(["c300"], stats, products)).toMatchObject({ eyebrow: "Можно взять побольше", name: "Латте 400 мл", priceKop: 30000 });
  });
  it("весовой товар не предлагается: берётся следующий обычный", () => {
    const withWeighted: ProductLite[] = [...products, { id: "cookie", name: "Печенье весовое", groupId: "b", groupName: "Выпечка", priceKop: 89000, isWeighted: true }];
    const st = coPurchaseStats([
      ...Array.from({ length: 8 }, () => ({ productIds: ["coffee", "cookie"], soldAt: new Date(), totalKop: 1 })),
      ...Array.from({ length: 4 }, () => ({ productIds: ["coffee", "croissant"], soldAt: new Date(), totalKop: 1 })),
    ]);
    expect(displaySuggestion(["coffee"], st, withWeighted)).toMatchObject({ name: "Круассан", priceKop: 19000 });
  });
  it("пустой чек и отсутствие статистики — без подсказки; товар уже в чеке не предлагается", () => {
    expect(displaySuggestion([], stats, products)).toBeNull();
    expect(displaySuggestion(["coffee"], undefined, products)).toBeNull();
    expect(displaySuggestion(["coffee", "croissant"], stats, products)).toBeNull();
  });
});

describe("оценка и сообщения экрана", () => {
  it("шкала 3 приводится к пяти", () => {
    expect(normalizeScore(3, 3)).toBe(5);
    expect(normalizeScore(2, 3)).toBe(3);
    expect(normalizeScore(1, 3)).toBe(1);
    expect(normalizeScore(4, 5)).toBe(4);
  });
  it("сообщения экрана принимают подсказку и чек для оценки и остаются совместимы со старыми", () => {
    const cart = { type: "cart", lines: [], subtotalKop: 0, discountKop: 0, totalKop: 0, hint: { eyebrow: "a", name: "b", priceKop: 100 } };
    expect(parseDisplayMsg(cart)).toMatchObject({ hint: { name: "b" } });
    expect(parseDisplayMsg({ ...cart, hint: undefined })).not.toBeNull();
    expect(parseDisplayMsg({ type: "paid", totalKop: 1, changeKop: 0, qr: null, emulated: true, receiptId: "abc" })).toMatchObject({ receiptId: "abc" });
    expect(parseDisplayMsg({ type: "paid", totalKop: 1, changeKop: 0, qr: null, emulated: true })).not.toBeNull();
  });
});
