import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { client, userClient, PASSWORD } from "../support/api";
import { db } from "@/server/db";
import { hashToken } from "@/server/auth/crypto";
import { totpCode } from "@/server/auth/totp";

beforeEach(() => {
  vi.stubEnv("PRIVILEGED_2FA_REQUIRED", "1");
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function enroll(c: ReturnType<typeof client>) {
  const setup = await c.call("POST", "/auth/2fa/setup", { password: PASSWORD });
  expect(setup.status).toBe(200);
  const secret: string = setup.data.secret;
  const enable = await c.call("POST", "/auth/2fa/enable", { code: totpCode(secret) });
  expect(enable.status).toBe(200);
  return secret;
}
async function fresh(c: ReturnType<typeof client>, secret: string) {
  vi.setSystemTime(Date.now() + 30_000);
  const step = await c.call("POST", "/auth/2fa/step-up", { code: totpCode(secret) });
  expect(step.status, JSON.stringify(step.data)).toBe(200);
}

describe("любая привилегированная сессия требует независимого фактора", () => {
  it.each(["OWNER", "CEO", "ADMIN", "FINANCE_MANAGER", "ACCOUNTANT"] as const)("%s: до подключения фактора кабинет закрыт", async (role) => {
    const { c, user } = await userClient(role);
    expect((await c.call("GET", "/auth/me")).status).toBe(401);
    expect((await c.call("POST", "/auth/2fa/backup", { code: "1234-5678" })).status).toBe(403);
    const secret = await enroll(c);
    expect((await c.call("GET", "/auth/me")).data.user.role).toBe(role);
    expect((await c.call("POST", "/auth/2fa/disable", { password: PASSWORD, code: totpCode(secret) })).status).toBe(403);
    const next = client();
    const login = await next.call("POST", "/auth/login", { email: user.email, password: PASSWORD });
    expect(login.data.twoFactorRequired).toBe(true);
    expect((await next.call("GET", "/auth/me")).status).toBe(401);
    expect((await next.call("POST", "/auth/2fa/verify", { code: totpCode(secret) })).status).toBe(400);
    vi.setSystemTime(Date.now() + 30_000);
    expect((await next.call("POST", "/auth/2fa/verify", { code: totpCode(secret) })).status).toBe(200);
    expect((await next.call("GET", "/auth/me")).status).toBe(200);
  });

  it("оставляет поддержку сотрудников администратору, но не права владельца и не финансы", async () => {
    const { c } = await userClient("ADMIN");
    const secret = await enroll(c);
    const { user: manager } = await userClient("FINANCE_MANAGER");
    const { user: seller } = await userClient("SELLER");
    await db.userPermission.create({ data: { userId: (await c.call("GET", "/auth/me")).data.user.id, permission: "finance.view", effect: "ALLOW" } });
    expect((await c.call("GET", "/finance/report")).status).toBe(403);
    expect((await c.call("GET", "/users")).status).toBe(200);
    expect((await c.call("PATCH", `/users/${seller.id}`, { role: "SELLER" })).data.error.code).toBe("step_up_required");
    await fresh(c, secret);
    expect((await c.call("PATCH", `/users/${manager.id}`, { resetPassword: "Different-Test-Password-22" })).status).toBe(403);
    expect((await c.call("PATCH", `/users/${seller.id}`, { role: "ADMIN" })).status).toBe(403);
    expect((await c.call("PATCH", `/users/${seller.id}`, { name: "Сотрудник" })).status).toBe(200);
    expect((await c.call("POST", "/accounts", { legalEntityId: (await db.legalEntity.findFirstOrThrow()).id, name: "Счёт", type: "BANK", openingDate: "2026-12-01", openingBalanceKop: 0 })).status).toBe(403);
  });

  it("выдача прав и выгрузка требуют свежего подтверждения, действующего только в своей сессии", async () => {
    const { c, user } = await userClient("OWNER");
    const secret = await enroll(c);
    const { user: target } = await userClient("SELLER");
    expect((await c.call("PATCH", `/users/${target.id}`, { role: "FINANCE_MANAGER" })).data.error.code).toBe("step_up_required");
    expect((await c.call("GET", "/export/pnl")).data.error.code).toBe("step_up_required");
    await fresh(c, secret);
    expect((await c.call("PATCH", `/users/${target.id}`, { role: "FINANCE_MANAGER" })).status).toBe(200);
    expect((await c.call("GET", "/export/pnl")).status).toBe(200);
    const kinds = (await db.auditLog.findMany({ where: { userId: user.id }, select: { action: true } })).map((r) => r.action);
    expect(kinds).toEqual(expect.arrayContaining(["auth.step_up", "user.updated", "report.exported"]));
    const next = client();
    await next.call("POST", "/auth/login", { email: user.email, password: PASSWORD });
    vi.setSystemTime(Date.now() + 30_000);
    expect((await next.call("POST", "/auth/2fa/verify", { code: totpCode(secret) })).status).toBe(200);
    expect((await next.call("GET", "/export/pnl")).data.error.code).toBe("step_up_required");
    vi.setSystemTime(Date.now() + 300_000);
    expect((await c.call("GET", "/export/pnl")).data.error.code).toBe("step_up_required");
  });

  it("закрывает старую сессию без доказательства второго фактора", async () => {
    vi.stubEnv("PRIVILEGED_2FA_REQUIRED", "0");
    const { c } = await userClient("OWNER");
    expect((await c.call("GET", "/auth/me")).status).toBe(200);
    vi.stubEnv("PRIVILEGED_2FA_REQUIRED", "1");
    vi.setSystemTime(Date.now() + 300_100);
    expect((await c.call("GET", "/auth/me")).status).toBe(401);
    expect((await c.call("POST", "/auth/2fa/setup", { password: PASSWORD })).status).toBe(401);
  });

  it("финансовый менеджер готовит расход и согласует чужие заявки; свою и счета — нет", async () => {
    const account = await db.account.create({ data: {
      legalEntityId: (await db.legalEntity.findFirstOrThrow()).id, name: "Тестовый счёт финансовой роли", type: "BANK", openingDate: new Date("2026-01-01"),
    } });
    const { c, user } = await userClient("FINANCE_MANAGER", { entities: [account.legalEntityId] });
    const secret = await enroll(c);
    await fresh(c, secret);
    const r = await c.call("POST", "/transactions", { kind: "EXPENSE", status: "COMPLETED", amountKop: 100, date: "2026-12-03", accountId: account.id, description: "Тестовый расход", recurrence: "NONE" });
    expect(r.status).toBe(201);
    expect(r.data.status).toBe("PENDING_APPROVAL");
    expect((await c.call("POST", `/transactions/${r.data.id}/approve`, { decision: "approve" })).status).toBe(403);
    const foreign = await db.transaction.create({ data: {
      legalEntityId: account.legalEntityId, accountId: account.id, kind: "EXPENSE", status: "PENDING_APPROVAL", amountKop: BigInt(200), date: new Date("2026-12-03"),
      description: "Заявка бухгалтера", recurrence: "NONE", createdById: (await db.user.findFirstOrThrow({ where: { role: "OWNER" } })).id,
    } });
    await fresh(c, secret);
    expect((await c.call("POST", `/transactions/${foreign.id}/approve`, { decision: "approve" })).status).toBe(200);
    expect(user.id).toBeTruthy();
    expect((await c.call("PATCH", `/accounts/${account.id}`, { name: "не должно измениться" })).status).toBe(403);
  });

  it("резервный код одноразовый и не разрешает выгрузку сам по себе", async () => {
    const { c, user } = await userClient("OWNER");
    await enroll(c);
    const code = "aa11-bb22";
    await db.backupCode.create({ data: { userId: user.id, codeHash: hashToken("backup:aa11bb22") } });
    const recovery = client(), replay = client();
    await recovery.call("POST", "/auth/login", { email: user.email, password: PASSWORD });
    await replay.call("POST", "/auth/login", { email: user.email, password: PASSWORD });
    expect((await recovery.call("POST", "/auth/2fa/backup", { code })).status).toBe(200);
    expect((await recovery.call("GET", "/auth/me")).status).toBe(200);
    expect((await recovery.call("GET", "/export/pnl")).data.error.code).toBe("step_up_required");
    expect((await replay.call("POST", "/auth/2fa/backup", { code })).status).toBe(401);
  });
});
