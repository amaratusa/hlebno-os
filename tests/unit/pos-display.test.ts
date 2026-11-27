import { describe, expect, it } from "vitest";
import { normalizePairCode, parseDisplayMsg } from "@/lib/pos/display";

describe("экран покупателя: разбор состояния", () => {
  it("принимает корзину, оплату и «спасибо», отсекает лишнее", () => {
    expect(parseDisplayMsg({ type: "idle", outlet: "Петроградская" })).toEqual({ type: "idle", outlet: "Петроградская" });
    expect(parseDisplayMsg({ type: "cart", lines: [{ name: "Багет", qty: "1 шт", amountKop: 16000 }], subtotalKop: 16000, discountKop: 0, totalKop: 16000 })?.type).toBe("cart");
    expect(parseDisplayMsg({ type: "paying", lines: [], totalKop: 100, method: "card" })?.type).toBe("paying");
    expect(parseDisplayMsg({ type: "paid", totalKop: 100, changeKop: 0, qr: null, emulated: true })?.type).toBe("paid");
    expect(parseDisplayMsg({ type: "cart" })).toBeNull();
    expect(parseDisplayMsg({ type: "hack", html: "<script>" })).toBeNull();
  });

  it("нормализует короткий код", () => {
    expect(normalizePairCode("k7m 2pq")).toBe("K7M2PQ");
    expect(normalizePairCode("ab-cd-ef")).toBe("ABCDEF");
  });
});
