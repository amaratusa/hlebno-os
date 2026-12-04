import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { client, ownerClient, userClient } from "../support/api";
import { db } from "@/server/db";
import { resetRateLimits } from "@/server/rate-limit";
import { PAIRING_TTL_MS } from "@/server/services/terminal-pairing";

let entityId: string;
let outletId: string;

async function issue(name?: string) {
  const owner = await ownerClient();
  const r = await owner.call("POST", "/pos/terminals/pairings", { outletId, name });
  expect(r.status).toBe(201);
  return { owner, ...(r.data as { id: string; code: string; expiresAt: string; name: string }) };
}
const exchange = (code: string, c = client()) => c.call("POST", "/terminal/pair", { code, deviceName: "Тестовый ПК" });

beforeAll(async () => {
  entityId = (await db.legalEntity.findFirstOrThrow()).id;
  outletId = (await db.outlet.create({ data: { legalEntityId: entityId, name: `Точка-код-${Math.random().toString(36).slice(2, 6)}`, city: "СПб", status: "OPEN" } })).id;
});
afterEach(() => { process.env.RATE_LIMIT = "off"; resetRateLimits(); });

describe("код привязки программы кассы", () => {
  it("выпускает 6 цифр на 10 минут; в БД только хэш", async () => {
    const p = await issue("Касса у входа");
    expect(p.code).toMatch(/^\d{6}$/);
    const ttl = new Date(p.expiresAt).getTime() - Date.now();
    expect(ttl).toBeGreaterThan(PAIRING_TTL_MS - 15_000);
    expect(ttl).toBeLessThanOrEqual(PAIRING_TTL_MS);
    const row = await db.posTerminalPairing.findUniqueOrThrow({ where: { id: p.id } });
    expect(row.codeHash).not.toContain(p.code);
    expect(JSON.stringify(row)).not.toContain(p.code);
    const list = await p.owner.call("GET", "/pos/terminals/pairings");
    expect(list.data.pairings.some((x: { id: string }) => x.id === p.id)).toBe(true);
    expect(JSON.stringify(list.data)).not.toContain(p.code);
  });

  it("выпускать может только руководитель; чужая точка недоступна", async () => {
    const seller = await userClient("SELLER", { entities: [entityId] });
    expect((await seller.c.call("POST", "/pos/terminals/pairings", { outletId })).status).toBe(403);
    expect((await client().call("POST", "/pos/terminals/pairings", { outletId })).status).toBe(401);
    expect((await (await ownerClient()).call("POST", "/pos/terminals/pairings", { outletId: "нет-такой" })).status).toBe(404);
  });

  it("обмен: код → ключ кассы, касса DESKTOP, кассиры точки видны по этому ключу", async () => {
    const p = await issue("Касса-программа");
    const r = await exchange(p.code);
    expect(r.status).toBe(201);
    const key = r.data.terminalKey as string;
    expect(key.length).toBeGreaterThan(20);
    const dev = client(); dev.cookie = `hos_terminal=${key}`;
    const st = await dev.call("GET", "/terminal");
    expect(st.data.terminal.name).toBe("Касса-программа");
    const list = await p.owner.call("GET", "/pos/terminals");
    const t = list.data.terminals.find((x: { id: string }) => x.id === r.data.terminal.id);
    expect(t.kind).toBe("DESKTOP");
    // в БД только хэш ключа
    expect(JSON.stringify(await db.posTerminal.findUniqueOrThrow({ where: { id: t.id } }))).not.toContain(key);
  });

  it("код одноразовый, в том числе при параллельном обмене", async () => {
    const p = await issue();
    const [a, b] = await Promise.all([exchange(p.code), exchange(p.code)]);
    expect([a.status, b.status].sort()).toEqual([201, 400]);
    expect((await exchange(p.code)).status).toBe(400);
    expect(await db.posTerminal.count({ where: { name: p.name, kind: "DESKTOP", outletId } })).toBeGreaterThanOrEqual(1);
  });

  it("истёкший, отменённый и перевыпущенный коды не работают", async () => {
    const e = await issue();
    await db.posTerminalPairing.update({ where: { id: e.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await exchange(e.code)).status).toBe(400);
    const c = await issue();
    expect((await c.owner.call("DELETE", `/pos/terminals/pairings/${c.id}`)).status).toBe(200);
    expect((await exchange(c.code)).status).toBe(400);
    const g = await issue();
    const re = await g.owner.call("POST", `/pos/terminals/pairings/${g.id}/regenerate`);
    expect(re.status).toBe(201);
    expect(re.data.code).not.toBe(g.code);
    expect((await exchange(g.code)).status).toBe(400);
    expect((await exchange(re.data.code)).status).toBe(201);
  });

  it("плохие форматы кода отклоняются одинаково", async () => {
    for (const code of ["", "12345", "1234567", "abcdef", "12 345"]) expect((await exchange(code)).status).toBeGreaterThanOrEqual(400);
  });

  it("подбор: после 8 промахов с одного IP обмен блокируется, даже с верным кодом", async () => {
    process.env.RATE_LIMIT = "on"; resetRateLimits();
    const p = await issue();
    const ip = { "x-forwarded-for": "203.0.113.7" };
    const wrong = p.code === "000000" ? "111111" : "000000";
    const c = client();
    let last = 0;
    for (let i = 0; i < 8; i++) last = (await c.call("POST", "/terminal/pair", { code: wrong }, ip)).status;
    expect(last).toBe(400);
    // Новый экземпляр программы не знает о локальных попытках, но общее окно сохраняется.
    resetRateLimits();
    const blocked = await c.call("POST", "/terminal/pair", { code: p.code }, ip);
    expect(blocked.status).toBe(429);
    // код при этом не сгорел
    expect((await db.posTerminalPairing.findUniqueOrThrow({ where: { id: p.id } })).usedAt).toBeNull();
  });

  it("отключённая касса-программа возвращается к экрану кода", async () => {
    const p = await issue();
    const r = await exchange(p.code);
    const dev = client(); dev.cookie = `hos_terminal=${r.data.terminalKey}`;
    expect((await dev.call("GET", "/terminal")).data.terminal).not.toBeNull();
    expect((await p.owner.call("DELETE", `/pos/terminals/${r.data.terminal.id}`)).status).toBe(200);
    expect((await dev.call("GET", "/terminal")).data.terminal).toBeNull();
  });
});
