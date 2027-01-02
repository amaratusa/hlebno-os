import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockDb, mockIssueSession, mockFetch } = vi.hoisted(() => {
  const mockDb = {
    storefrontChallenge: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      create: vi.fn(),
    },
    siteTelegramLink: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(mockDb)),
  };
  const mockIssueSession = vi.fn(async (phone: string) => ({
    token: "tok_" + "a".repeat(40),
    user: { id: "acc_1", customerId: "cust_1", phone, name: "Тест" },
    created: false,
    welcomeBonus: 0,
  }));
  const mockFetch = vi.fn(async () => ({
    ok: true,
    json: async () => ({ ok: true, result: { message_id: 42 } }),
    text: async () => "",
  }));
  return { mockDb, mockIssueSession, mockFetch };
});

vi.mock("@/server/db", () => ({ db: mockDb }));
vi.mock("@/server/services/site-api", async (orig) => {
  const actual = await orig<typeof import("@/server/services/site-api")>();
  return {
    ...actual,
    issueSitePhoneSession: mockIssueSession,
  };
});
vi.mock("@/server/services/storefront-rate-limit", () => ({
  hitStorefrontLimit: vi.fn(async () => false),
}));

import {
  claimSiteTelegramSession,
  getSiteTelegramStatus,
  handleSiteTelegramWebhook,
  normalizeSitePhone,
} from "@/server/site/telegram-auth";
import { parseSiteNutrition } from "@/server/services/site-api";

describe("site telegram auth", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SITE_TG_BOT_TOKEN = "test-token";
    vi.stubGlobal("fetch", mockFetch);
  });

  it("normalizes Russian phone numbers to +7XXXXXXXXXX", () => {
    expect(normalizeSitePhone("+7 (921) 555-12-34")).toBe("+79215551234");
    expect(normalizeSitePhone("8 921 555 12 34")).toBe("+79215551234");
    expect(normalizeSitePhone("9215551234")).toBe("+79215551234");
  });

  it("rejects non-Russian or malformed phones", () => {
    expect(() => normalizeSitePhone("+1 555 123 4567")).toThrow();
    expect(() => normalizeSitePhone("abc")).toThrow();
    expect(() => normalizeSitePhone("")).toThrow();
  });

  it("rejects shared contact when contact.user_id !== from.id", async () => {
    await handleSiteTelegramWebhook({
      message: {
        chat: { id: 1001 },
        from: { id: 1001, username: "alice", first_name: "Alice" },
        contact: { phone_number: "+79215551234", user_id: 9999 },
      },
    });
    expect(mockDb.siteTelegramLink.upsert).not.toHaveBeenCalled();
    expect(mockFetch).toHaveBeenCalled();
  });

  it("confirms login_<nonce> challenge on matching contact and claims once", async () => {
    const future = new Date(Date.now() + 60_000);
    mockDb.siteTelegramLink.findUnique.mockResolvedValueOnce({ pendingLinkToken: "abcdef0123456789" });
    mockDb.storefrontChallenge.findFirst.mockResolvedValueOnce({ id: "ch_1" });
    mockDb.storefrontChallenge.update.mockResolvedValue({});

    await handleSiteTelegramWebhook({
      message: {
        chat: { id: 1001 },
        from: { id: 1001, username: "alice", first_name: "Alice" },
        contact: { phone_number: "79215551234", user_id: 1001 },
      },
    });

    expect(mockDb.siteTelegramLink.upsert).toHaveBeenCalledTimes(1);
    expect(mockDb.storefrontChallenge.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "ch_1" },
        data: expect.objectContaining({ consentVersion: "confirmed" }),
      }),
    );

    mockDb.storefrontChallenge.findUnique.mockResolvedValueOnce({
      channel: "telegram",
      used: false,
      consentVersion: "confirmed",
      sentAt: new Date(),
      expiresAt: future,
    });
    const st = await getSiteTelegramStatus("ch_1");
    expect(st.status).toBe("confirmed");

    mockDb.storefrontChallenge.findUnique.mockResolvedValueOnce({
      id: "ch_1",
      channel: "telegram",
      contact: "+79215551234",
      used: false,
      consentVersion: "confirmed",
      expiresAt: future,
      telegramChatId: "1001",
    });
    mockDb.storefrontChallenge.updateMany.mockResolvedValueOnce({ count: 1 });
    const claimed = await claimSiteTelegramSession({ challengeId: "ch_1", phone: "+7 (921) 555-12-34" });
    expect(claimed.ok).toBe(true);
    expect(claimed.token).toContain("tok_");

    // Replay must fail
    mockDb.storefrontChallenge.findUnique.mockResolvedValueOnce({
      id: "ch_1",
      channel: "telegram",
      contact: "+79215551234",
      used: true,
      consentVersion: "verified",
      expiresAt: future,
    });
    await expect(claimSiteTelegramSession({ challengeId: "ch_1", phone: "+79215551234" })).rejects.toThrow();
  });
});

describe("parseSiteNutrition", () => {
  it("returns null for empty or invalid values without inventing numbers", () => {
    expect(parseSiteNutrition(null)).toBeNull();
    expect(parseSiteNutrition("")).toBeNull();
    expect(parseSiteNutrition("not json")).toBeNull();
    expect(parseSiteNutrition("{}")).toBeNull();
  });

  it("parses valid structured JSON nutrition", () => {
    expect(parseSiteNutrition(JSON.stringify({ kcal: 245, protein: 7.4, fat: 1.8, carbs: 48.2 }))).toEqual({
      kcal: 245,
      protein: 7.4,
      fat: 1.8,
      carbs: 48.2,
    });
  });
});
