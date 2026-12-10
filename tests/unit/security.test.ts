import { describe, expect, it, beforeAll } from "vitest";

beforeAll(() => { process.env.SESSION_SECRET ??= "unit-test-secret-at-least-32-characters!!"; });

describe("TOTP (RFC 6238)", () => {
  it("совпадает с тестовым вектором RFC 6238 (SHA-1)", async () => {
    const { base32Encode, totpCode } = await import("@/server/auth/totp");
    const secret = base32Encode(Buffer.from("12345678901234567890"));
    // RFC 6238, T = 59 c → 94287082 (8 цифр); 6 младших цифр — 287082.
    expect(totpCode(secret, 59_000)).toBe("287082");
    expect(totpCode(secret, 1_111_111_109_000)).toBe("081804");
  });
  it("принимает соседнее окно и отклоняет неверный код", async () => {
    const { generateTotpSecret, totpCode, verifyTotp } = await import("@/server/auth/totp");
    const s = generateTotpSecret();
    const now = 1_800_000_000_000;
    expect(verifyTotp(s, totpCode(s, now - 30_000), now)).toBe(true);
    expect(verifyTotp(s, totpCode(s, now - 120_000), now)).toBe(false);
    expect(verifyTotp(s, "abc", now)).toBe(false);
  });
});

describe("шифрование и токены", () => {
  it("AES-GCM: расшифровка и защита от подмены", async () => {
    const { encrypt, decrypt, hashToken, randomToken } = await import("@/server/auth/crypto");
    const c = encrypt("JBSWY3DPEHPK3PXP");
    expect(c).not.toContain("JBSWY3DPEHPK3PXP");
    expect(decrypt(c)).toBe("JBSWY3DPEHPK3PXP");
    const tampered = c.slice(0, -2) + (c.endsWith("A") ? "BB" : "AA");
    expect(() => decrypt(tampered)).toThrow();
    const t = randomToken();
    expect(t.length).toBeGreaterThan(30);
    expect(hashToken(t)).not.toBe(t);
    expect(hashToken(t)).toBe(hashToken(t));
  });
  it("пароли: bcrypt и политика", async () => {
    const { hashPassword, verifyPassword, passwordProblems } = await import("@/server/auth/password");
    const h = await hashPassword("Correct-Horse-1");
    expect(await verifyPassword("Correct-Horse-1", h)).toBe(true);
    expect(await verifyPassword("wrong", h)).toBe(false);
    expect(passwordProblems("short1")).not.toBeNull();
    expect(passwordProblems("onlyletterslong")).not.toBeNull();
    expect(passwordProblems("Letters-and-1")).toBeNull();
  }, 20_000);
});

describe("RBAC", () => {
  it("роли и индивидуальные разрешения", async () => {
    const { resolvePermissions, ROLE_PERMISSIONS } = await import("@/server/auth/permissions");
    expect(resolvePermissions("OWNER", []).has("users.manage")).toBe(true);
    expect(resolvePermissions("CEO", []).has("users.manage")).toBe(false);
    expect(resolvePermissions("SELLER", []).has("finance.view")).toBe(false);
    expect(resolvePermissions("BAKER", []).has("investments.view")).toBe(false);
    expect(ROLE_PERMISSIONS.TECHNOLOGIST).toContain("recipes.view");
    expect(ROLE_PERMISSIONS.ACCOUNTANT).not.toContain("finance.approve");
    expect(resolvePermissions("FINANCE_MANAGER", []).has("finance.approve")).toBe(true);
    for (const role of ["ADMIN", "ACCOUNTANT", "OUTLET_MANAGER", "SELLER"] as const) {
      // право согласования расходов нельзя выдать индивидуально — только роли OWNER, CEO, FINANCE_MANAGER
      expect(resolvePermissions(role, [{ permission: "finance.approve", effect: "ALLOW" }]).has("finance.approve"), role).toBe(false);
    }
    expect(resolvePermissions("FINANCE_MANAGER", [{ permission: "finance.approve", effect: "DENY" }]).has("finance.approve")).toBe(false);
    const p = resolvePermissions("SELLER", [{ permission: "suppliers.view", effect: "ALLOW" }, { permission: "dashboard.view", effect: "DENY" }, { permission: "bogus", effect: "ALLOW" }]);
    expect(p.has("suppliers.view")).toBe(true);
    expect(p.has("dashboard.view")).toBe(false);
    expect(p.has("bogus" as never)).toBe(false);
    expect(p.size).toBe(resolvePermissions("SELLER", []).size); // +1 ALLOW, −1 DENY
    expect(ROLE_PERMISSIONS.BAKER).not.toContain("recipes.view");
    expect(ROLE_PERMISSIONS.COURIER).toEqual(expect.arrayContaining(["delivery.own"]));
    expect(ROLE_PERMISSIONS.COURIER).not.toContain("delivery.view");
    for (const role of ["SELLER", "BAKER", "STOREKEEPER", "COURIER"] as const) {
      expect(resolvePermissions(role, []).has("tasks.view"), role).toBe(true);
      expect(resolvePermissions(role, []).has("tasks.edit"), role).toBe(false);
    }
    for (const role of ["OWNER", "CEO", "ADMIN", "OUTLET_MANAGER", "TECHNOLOGIST", "FINANCE_MANAGER", "ACCOUNTANT"] as const) {
      expect(resolvePermissions(role, []).has("tasks.edit"), role).toBe(true);
    }
    expect(resolvePermissions("SELLER", [{ permission: "tasks.edit", effect: "ALLOW" }]).has("tasks.edit")).toBe(true);
    const denied = resolvePermissions("OUTLET_MANAGER", [{ permission: "tasks.edit", effect: "DENY" }]);
    expect(denied.has("tasks.edit")).toBe(false);
    expect(denied.has("tasks.view")).toBe(true);
  });
});
