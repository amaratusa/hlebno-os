import { afterEach, describe, expect, it, vi } from "vitest";
import { BLOB_KEY_PREFIX, hasPersistentStorage, isBlobKey, newRelativeKey } from "@/server/services/media-storage";

describe("media-storage", () => {
  afterEach(() => {
    delete process.env.BLOB_READ_WRITE_TOKEN;
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("отличает ключ Blob от локального пути", () => {
    expect(isBlobKey("attachments/2026-12/abc")).toBe(false);
    expect(isBlobKey(`${BLOB_KEY_PREFIX}https://example.blob.vercel-storage.com/attachments/x.jpg`)).toBe(true);
  });

  it("постоянное хранилище есть только при токене", () => {
    expect(hasPersistentStorage()).toBe(false);
    process.env.BLOB_READ_WRITE_TOKEN = "test-token";
    expect(hasPersistentStorage()).toBe(true);
  });

  it("ключ содержит папку, месяц и расширение по типу", () => {
    const key = newRelativeKey("attachments", "image/jpeg");
    expect(key).toMatch(/^attachments\/\d{4}-\d{2}\/[0-9a-f-]+\.jpg$/);
  });
});
