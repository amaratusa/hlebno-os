import { describe, it, expect } from "vitest";
import { AppError } from "@/server/errors";
import {
  BONUS_LOGIN_REQUIRED_MESSAGE,
  BONUS_OVER_LIMIT_MESSAGE,
  maxSiteBonusRedeem,
  resolveSiteBonusRedeem,
} from "@/lib/loyalty/site-bonus-redeem";
import { siteCardQrPayload, siteCardShortCode } from "@/lib/loyalty/site-card-code";

function msg(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).status).toBe(400);
    return (err as AppError).message;
  }
  throw new Error("expected error");
}

describe("resolveSiteBonusRedeem", () => {
  it("max is min(balance, 25% of goods)", () => {
    expect(maxSiteBonusRedeem(200, 1000)).toBe(200);
    expect(maxSiteBonusRedeem(900, 1000)).toBe(250);
    expect(maxSiteBonusRedeem(0, 1000)).toBe(0);
    expect(maxSiteBonusRedeem(900, 101)).toBe(25);
  });

  it("returns 0 when nothing requested", () => {
    expect(resolveSiteBonusRedeem({ loggedIn: true, useBonuses: false, balance: 200, subtotalRub: 1000 })).toBe(0);
    expect(resolveSiteBonusRedeem({ loggedIn: false, useBonuses: false, bonusAmount: 0, balance: 0, subtotalRub: 1000 })).toBe(0);
  });

  it("accepts an amount within the limit", () => {
    expect(resolveSiteBonusRedeem({ loggedIn: true, useBonuses: true, bonusAmount: 120, balance: 200, subtotalRub: 1000 })).toBe(120);
    expect(resolveSiteBonusRedeem({ loggedIn: true, useBonuses: true, bonusAmount: 250, balance: 900, subtotalRub: 1000 })).toBe(250);
  });

  it("legacy client without amount redeems the maximum", () => {
    expect(resolveSiteBonusRedeem({ loggedIn: true, useBonuses: true, balance: 900, subtotalRub: 1000 })).toBe(250);
  });

  it("rejects an amount above the limit instead of trusting the client", () => {
    expect(msg(() => resolveSiteBonusRedeem({ loggedIn: true, useBonuses: true, bonusAmount: 251, balance: 900, subtotalRub: 1000 }))).toBe(BONUS_OVER_LIMIT_MESSAGE);
    expect(msg(() => resolveSiteBonusRedeem({ loggedIn: true, useBonuses: true, bonusAmount: 201, balance: 200, subtotalRub: 1000 }))).toBe(BONUS_OVER_LIMIT_MESSAGE);
    expect(msg(() => resolveSiteBonusRedeem({ loggedIn: true, useBonuses: false, bonusAmount: 50, balance: 0, subtotalRub: 1000 }))).toBe(BONUS_OVER_LIMIT_MESSAGE);
  });

  it("rejects guests who try to redeem", () => {
    expect(msg(() => resolveSiteBonusRedeem({ loggedIn: false, useBonuses: true, balance: 0, subtotalRub: 1000 }))).toBe(BONUS_LOGIN_REQUIRED_MESSAGE);
    expect(msg(() => resolveSiteBonusRedeem({ loggedIn: false, useBonuses: false, bonusAmount: 10, balance: 0, subtotalRub: 1000 }))).toBe(BONUS_LOGIN_REQUIRED_MESSAGE);
  });
});

describe("site card code", () => {
  it("is stable, 8 digits, and QR payload has no personal data", () => {
    const code = siteCardShortCode("LD-1A2B3C4D");
    expect(code).toMatch(/^\d{8}$/);
    expect(siteCardShortCode("LD-1A2B3C4D")).toBe(code);
    expect(siteCardQrPayload("LD-1A2B3C4D")).toBe("ladno:card:LD-1A2B3C4D");
  });
});
