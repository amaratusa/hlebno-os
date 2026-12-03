import { describe, expect, it } from "vitest";
import { client, ownerClient, userClient, PASSWORD } from "../support/api";
import { db } from "@/server/db";
import { totpCode } from "@/server/auth/totp";

describe("аутентификация", () => {
  it("вход, /auth/me, выход", async () => {
    const c = await ownerClient();
    expect(c.cookie).toMatch(/^hos_session=/);
    const me = await c.call("GET", "/auth/me");
    expect(me.status).toBe(200);
    expect(me.data.user.role).toBe("OWNER");
    expect(me.data.user).not.toHaveProperty("passwordHash");
    await c.call("POST", "/auth/logout");
    expect((await c.call("GET", "/auth/me")).status).toBe(401);
  });

  it("неверный пароль — 401 без раскрытия, существует ли пользователь", async () => {
    const a = await client().call("POST", "/auth/login", { email: "owner@test.local", password: "wrong-password-1" });
    const b = await client().call("POST", "/auth/login", { email: "nobody@test.local", password: "wrong-password-1" });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.data.error.message).toBe(b.data.error.message);
  });

  it("блокировка после 5 неудачных попыток", async () => {
    const { user } = await userClient("SELLER");
    for (let i = 0; i < 5; i++) await client().call("POST", "/auth/login", { email: user.email, password: "wrong-password-1" });
    const r = await client().call("POST", "/auth/login", { email: user.email, password: PASSWORD });
    expect(r.status).toBe(401);
    expect(r.data.error.message).toMatch(/15 минут/);
  });

  it("запрос без сессии — 401; с чужим Origin — 403", async () => {
    expect((await client().call("GET", "/projects")).status).toBe(401);
    const c = await ownerClient();
    const r = await c.call("POST", "/suppliers", { name: "X" }, { origin: "https://evil.example" });
    expect(r.status).toBe(403);
  });

  it("2FA: настройка, вход со вторым фактором", async () => {
    const { c, user } = await userClient("FINANCE_MANAGER");
    const setup = await c.call("POST", "/auth/2fa/setup", { password: PASSWORD });
    expect(setup.data.otpauthUri).toMatch(/^otpauth:\/\/totp\//);
    const stored = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(stored.totpSecret).not.toContain(setup.data.secret);
    expect((await c.call("POST", "/auth/2fa/enable", { code: "000000" })).status).toBe(400);
    expect((await c.call("POST", "/auth/2fa/enable", { code: totpCode(setup.data.secret), password: PASSWORD })).status).toBe(200);

    const c2 = client();
    const login = await c2.call("POST", "/auth/login", { email: user.email, password: PASSWORD });
    expect(login.data.twoFactorRequired).toBe(true);
    expect((await c2.call("GET", "/transactions")).status).toBe(401);
    expect((await c2.call("POST", "/auth/2fa/verify", { code: totpCode(setup.data.secret) })).status).toBe(200);
    expect((await c2.call("GET", "/transactions")).status).toBe(200);
  });

  it("смена пароля завершает остальные сессии", async () => {
    const { c, user } = await userClient("ACCOUNTANT");
    const other = client();
    await other.call("POST", "/auth/login", { email: user.email, password: PASSWORD });
    expect((await other.call("GET", "/auth/me")).status).toBe(200);
    expect((await c.call("POST", "/auth/password", { currentPassword: PASSWORD, newPassword: "New-Password-456" })).status).toBe(200);
    expect((await other.call("GET", "/auth/me")).status).toBe(401);
    expect((await c.call("GET", "/auth/me")).status).toBe(200);
  });
});
