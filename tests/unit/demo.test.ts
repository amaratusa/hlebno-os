import { afterEach, describe, expect, it } from "vitest";
import { assertGuestAllowed, assertUploadsAllowed, demoLoginHint } from "@/server/demo";
import type { AuthCtx } from "@/server/auth/context";

const ctx = (email: string) => ({ user: { email } }) as unknown as AuthCtx;

describe("демо-режим", () => {
  afterEach(() => { delete process.env.DEMO_MODE; delete process.env.DEMO_GUEST_EMAIL; delete process.env.DEMO_GUEST_PASSWORD; delete process.env.BLOB_READ_WRITE_TOKEN; });

  it("вне демо ничего не ограничивает", () => {
    expect(() => assertUploadsAllowed()).not.toThrow();
    process.env.DEMO_GUEST_EMAIL = "guest@x.local";
    expect(() => assertGuestAllowed(ctx("guest@x.local"), "POST", "/auth/password")).not.toThrow();
    expect(demoLoginHint()).toBeNull();
  });

  it("в демо запрещает загрузки и опасные действия гостя", () => {
    process.env.DEMO_MODE = "1";
    process.env.DEMO_GUEST_EMAIL = "guest@x.local";
    expect(() => assertUploadsAllowed()).toThrow();
    expect(() => assertGuestAllowed(ctx("Guest@x.local"), "POST", "/auth/password")).toThrow();
    expect(() => assertGuestAllowed(ctx("guest@x.local"), "PATCH", "/users/abc")).toThrow();
    expect(() => assertGuestAllowed(ctx("guest@x.local"), "POST", "/tasks")).not.toThrow();
    expect(() => assertGuestAllowed(ctx("admin@x.local"), "POST", "/auth/password")).not.toThrow();
    expect(() => assertGuestAllowed(ctx("seller@hlebno.local"), "POST", "/auth/password")).toThrow();
    expect(() => assertGuestAllowed(ctx("seller@hlebno.local"), "POST", "/auth/2fa/setup")).toThrow();
    expect(() => assertGuestAllowed(ctx("seller@hlebno.local"), "GET", "/pos/bootstrap")).not.toThrow();
    expect(() => assertGuestAllowed(ctx("guest@x.local"), "POST", "/ai/ask")).not.toThrow();
    expect(() => assertGuestAllowed(ctx("guest@x.local"), "POST", "/ai/summary/refresh")).not.toThrow();
    expect(() => assertGuestAllowed(ctx("guest@x.local"), "PATCH", "/settings/ai.allowExternal")).toThrow();
  });

  it("в демо разрешает загрузку, если подключено постоянное хранилище", () => {
    process.env.DEMO_MODE = "1";
    expect(() => assertUploadsAllowed()).toThrow();
    process.env.BLOB_READ_WRITE_TOKEN = "test-token";
    expect(() => assertUploadsAllowed()).not.toThrow();
  });
});
