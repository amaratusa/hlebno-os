import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { db } from "@/server/db";
import { hitShared, resetRateLimits } from "@/server/rate-limit";

const prev = process.env.RATE_LIMIT;
beforeAll(() => { process.env.RATE_LIMIT = "on"; });
afterAll(() => { process.env.RATE_LIMIT = prev; resetRateLimits(); });

describe("общее окно попыток (RateLimitBucket)", () => {
  it("считает попытки в базе: другой экземпляр (пустая память) тоже упирается в лимит", async () => {
    const key = `test-shared:${Date.now()}:${Math.random()}`;
    const l = { limit: 3, windowMs: 60_000 };
    for (let i = 0; i < 3; i++) expect(await hitShared(key, l)).toBeNull();
    resetRateLimits(); // как будто запрос пришёл на другой экземпляр сервера
    const wait = await hitShared(key, l);
    expect(wait).toBeGreaterThan(0);
    const row = await db.rateLimitBucket.findUniqueOrThrow({ where: { key: createHash("sha256").update(key).digest("hex") } });
    expect(row.count).toBe(4);
    expect(await db.rateLimitBucket.count({ where: { key } })).toBe(0); // email/ключ в открытом виде не хранится
  });

  it("истёкшее окно начинается заново", async () => {
    const key = `test-expire:${Date.now()}`;
    const l = { limit: 1, windowMs: 1_000 };
    const t0 = Date.now();
    expect(await hitShared(key, l, t0)).toBeNull();
    resetRateLimits();
    expect(await hitShared(key, l, t0 + 10)).toBeGreaterThan(0);
    resetRateLimits();
    expect(await hitShared(key, l, t0 + 5_000)).toBeNull();
  });
});
