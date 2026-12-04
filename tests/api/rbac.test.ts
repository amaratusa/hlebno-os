import { beforeAll, describe, expect, it } from "vitest";
import { client, ownerClient, userClient, PASSWORD } from "../support/api";
import { db } from "@/server/db";

let entityId: string;
beforeAll(async () => {
  entityId = (await db.legalEntity.findFirstOrThrow()).id;
});

describe("права доступа (проверка на сервере)", () => {
  it("продавец не видит финансы, инвестиции, пользователей и журнал", async () => {
    const { c } = await userClient("SELLER", { entities: [entityId] });
    for (const path of ["/transactions", "/finance/report", "/investments", "/users", "/audit", "/projects", "/suppliers"]) {
      expect((await c.call("GET", path)).status, path).toBe(403);
    }
    expect((await c.call("GET", "/auth/me")).status).toBe(200);
  });

  it("технолог не получает финансовых данных", async () => {
    const { c } = await userClient("TECHNOLOGIST", { entities: [entityId] });
    expect((await c.call("GET", "/transactions")).status).toBe(403);
    expect((await c.call("GET", "/suppliers")).status).toBe(200);
    expect((await c.call("POST", "/suppliers", { name: "Мельница" })).status).toBe(403);
  });

  it("администратор не может назначить собственника и выдать права шире своих", async () => {
    const { c } = await userClient("ADMIN");
    const r1 = await c.call("POST", "/users", { email: `x1-${Date.now()}@test.local`, name: "X", role: "OWNER", password: "Valid-Pass-123" });
    expect(r1.status).toBe(400);
    const r2 = await c.call("POST", "/users", { email: `x2-${Date.now()}@test.local`, name: "X", role: "CEO", password: "Valid-Pass-123" });
    expect(r2.status).toBe(403);
    const ok = await c.call("POST", "/users", { email: `x3-${Date.now()}@test.local`, name: "Продавец", role: "SELLER", password: "Valid-Pass-123" });
    expect(ok.status).toBe(201);
    const r3 = await c.call("PATCH", `/users/${ok.data.id}`, { permissions: [{ permission: "finance.view", effect: "ALLOW" }] });
    expect(r3.status).toBe(403);
    const owner = await db.user.findFirstOrThrow({ where: { role: "OWNER" } });
    expect((await c.call("PATCH", `/users/${owner.id}`, { resetPassword: "Hijack-Pass-123" })).status).toBe(403);
  });

  it("индивидуальный запрет перекрывает роль", async () => {
    const owner = await ownerClient();
    const { c, user } = await userClient("FINANCE_MANAGER", { entities: [entityId] });
    expect((await c.call("GET", "/finance/report")).status).toBe(200);
    expect((await owner.call("PATCH", `/users/${user.id}`, { permissions: [{ permission: "finance.view", effect: "DENY" }] })).status).toBe(200);
    expect((await c.call("GET", "/finance/report")).status).toBe(401);
    const next = client();
    expect((await next.call("POST", "/auth/login", { email: user.email, password: PASSWORD })).status).toBe(200);
    expect((await next.call("GET", "/finance/report")).status).toBe(403);
  });

  it("сотрудник без доступа к юрлицу не видит его данные", async () => {
    const owner = await ownerClient();
    const acc = await owner.call("POST", "/accounts", { legalEntityId: entityId, name: "Счёт изоляции", type: "BANK", openingDate: "2027-01-01", openingBalanceKop: 0 });
    expect(acc.status).toBe(201);
    const { c } = await userClient("ACCOUNTANT", { entities: [] });
    const list = await c.call("GET", "/accounts");
    expect(list.status).toBe(200);
    expect(list.data.find((a: { id: string }) => a.id === acc.data.id)).toBeUndefined();
    const tx = await c.call("POST", "/transactions", { kind: "INCOME", status: "COMPLETED", amountKop: 100, date: "2027-01-02", accountId: acc.data.id, description: "Чужой счёт", recurrence: "NONE" });
    expect(tx.status).toBe(403);
  });
});
