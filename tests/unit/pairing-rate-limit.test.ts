import { afterEach, describe, expect, it, vi } from "vitest";
import { hitShared, resetRateLimits } from "../../src/server/rate-limit";

const mock = vi.hoisted(() => ({ query: vi.fn(), execute: vi.fn() }));
vi.mock("../../src/server/db", () => ({ db: { $queryRaw: mock.query, $executeRaw: mock.execute } }));

afterEach(() => {
  resetRateLimits();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("общее окно привязки кассы", () => {
  const strict = { requireShared: true };
  const window = { limit: 1, windowMs: 2000 };
  const at = Date.now();

  it("учитывает решение общей базы после сброса памяти процесса", async () => {
    vi.stubEnv("RATE_LIMIT", "on");
    mock.query.mockResolvedValueOnce([{ count: 1, resetAt: new Date(at + 2000) }])
      .mockResolvedValueOnce([{ count: 2, resetAt: new Date(at + 2000) }])
      .mockResolvedValueOnce([{ count: 1, resetAt: new Date(at + 4100) }]);
    expect(await hitShared("test:pair:same", window, at, strict)).toBeNull();
    resetRateLimits();
    expect(await hitShared("test:pair:same", window, at + 100, strict)).toBeGreaterThan(0);
    resetRateLimits();
    expect(await hitShared("test:pair:same", window, at + 2100, strict)).toBeNull();
  });

  it("если счётчик недоступен, привязка останавливается с 503", async () => {
    vi.stubEnv("RATE_LIMIT", "on");
    mock.query.mockRejectedValueOnce(new Error("смоделированный отказ базы"));
    await expect(hitShared("test:pair:strict", window, at, strict)).rejects.toMatchObject({ status: 503, code: "shared_rate_limit_unavailable" });
  });
});
