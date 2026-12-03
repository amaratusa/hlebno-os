import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { client, ownerClient, userClient, PASSWORD, type Client } from "../support/api";
import { db } from "@/server/db";
import { hashPassword } from "@/server/auth/password";

let entityId: string;
let owner: Client;

const cookieValue = (c: Client, name: string) => c.cookie?.split("; ").find((x) => x.startsWith(`${name}=`))?.slice(name.length + 1) ?? null;

/** Точка, касса на ней и «кассовый компьютер» — клиент только с cookie кассы. */
async function setupTerminal(idleLockMin = 5) {
  const tag = Math.random().toString(36).slice(2, 7);
  const outlet = await db.outlet.create({ data: { legalEntityId: entityId, name: `Точка-${tag}`, city: "Санкт-Петербург", status: "OPEN" } });
  const admin = await ownerClient();
  const r = await admin.call("POST", "/pos/terminals", { outletId: outlet.id, idleLockMin });
  expect(r.status).toBe(201);
  const token = cookieValue(admin, "hos_terminal");
  expect(token).toBeTruthy();
  const device = () => { const c = client(); c.cookie = `hos_terminal=${token}`; return c; };
  return { outlet, admin, terminalId: r.data.terminal.id as string, device };
}

async function cashier(role: "SELLER" | "OUTLET_MANAGER", pin: string, outletId?: string) {
  const u = await userClient(role, { entities: [entityId], outletId });
  await db.user.update({ where: { id: u.user.id }, data: { posPinHash: await hashPassword(pin) } });
  return u.user;
}

beforeAll(async () => {
  entityId = (await db.legalEntity.findFirstOrThrow()).id;
  owner = await ownerClient();
  await db.integrationState.deleteMany({ where: { key: "atol" } });
});
afterEach(() => { delete process.env.DEMO_MODE; });

describe("касса точки: включение", () => {
  it("отмечать браузер кассой может только руководитель с настройками", async () => {
    const outlet = await db.outlet.create({ data: { legalEntityId: entityId, name: "Точка-права", city: "СПб", status: "OPEN" } });
    const seller = await userClient("SELLER", { entities: [entityId] });
    expect((await seller.c.call("POST", "/pos/terminals", { outletId: outlet.id })).status).toBe(403);
    const ok = await owner.call("POST", "/pos/terminals", { outletId: outlet.id });
    expect(ok.status).toBe(201);
    expect(ok.res.headers.getSetCookie().some((c) => c.startsWith("hos_terminal=") && c.includes("HttpOnly"))).toBe(true);
  });

  it("без cookie кассы экран входа пуст; с cookie — точка и её кассиры с PIN (без владельца)", async () => {
    expect((await client().call("GET", "/terminal")).data.terminal).toBeNull();
    const t = await setupTerminal();
    const anna = await cashier("SELLER", "2468");
    const noPin = await userClient("SELLER", { entities: [entityId] });
    const st = await t.device().call("GET", "/terminal");
    expect(st.status).toBe(200);
    expect(st.data.terminal.outletName).toBe(t.outlet.name);
    const ids = st.data.cashiers.map((c: { id: string }) => c.id);
    expect(ids).toContain(anna.id);
    expect(ids).not.toContain(noPin.user.id);
    const ownerUser = await db.user.findUniqueOrThrow({ where: { email: "owner@test.local" } });
    expect(ids).not.toContain(ownerUser.id);
    // Списка сотрудников нет без кассы: подделанная cookie ничего не даёт.
    const fake = client(); fake.cookie = "hos_terminal=" + "x".repeat(43);
    expect((await fake.call("GET", "/terminal")).data.cashiers).toEqual([]);
  });
});

describe("касса точки: вход по PIN", () => {
  it("верный PIN — сессия с кассовыми правами, сразу в кассу; неверный — отказ", async () => {
    const t = await setupTerminal();
    const anna = await cashier("OUTLET_MANAGER", "2468", t.outlet.id);
    const dev = t.device();
    expect((await dev.call("POST", "/terminal/login", { userId: anna.id, pin: "1357" })).status).toBe(400);
    const r = await dev.call("POST", "/terminal/login", { userId: anna.id, pin: "2468" });
    expect(r.status).toBe(200);
    expect(r.data.cashier.name).toBe(anna.name);
    const me = await dev.call("GET", "/auth/me");
    expect(me.status).toBe(200);
    expect(me.data.permissions).toContain("pos.use");
    expect(me.data.permissions).toContain("pos.approve");
    expect(me.data.permissions).not.toContain("finance.request");
    expect(me.data.permissions).not.toContain("staff.edit");
    const boot = await dev.call("GET", "/pos/bootstrap");
    expect(boot.data.cashierAuthenticated).toBe(true);
    expect(boot.data.cashier.id).toBe(anna.id);
    expect(boot.data.outlets.map((o: { id: string }) => o.id)).toEqual([t.outlet.id]);
    expect(boot.data.terminal).toMatchObject({ id: t.terminalId, idleLockMin: 5, pinSession: true });
    expect(boot.data.nav.messenger).toBe(true);
    const session = await db.session.findFirstOrThrow({ where: { userId: anna.id, revokedAt: null, terminalId: t.terminalId } });
    expect(session.viaPin).toBe(true);
  });

  it("сотрудник без права кассы или чужого юрлица не входит", async () => {
    const t = await setupTerminal();
    const baker = await userClient("BAKER", { entities: [entityId] });
    await db.user.update({ where: { id: baker.user.id }, data: { posPinHash: await hashPassword("2468") } });
    expect((await t.device().call("POST", "/terminal/login", { userId: baker.user.id, pin: "2468" })).status).toBe(400);
    expect((await client().call("POST", "/terminal/login", { userId: baker.user.id, pin: "2468" })).status).toBe(401);
  });

  it("5 неверных PIN подряд — PIN блокируется даже для верного", async () => {
    const t = await setupTerminal();
    const u = await cashier("SELLER", "2468");
    const dev = t.device();
    for (let i = 0; i < 5; i++) expect((await dev.call("POST", "/terminal/login", { userId: u.id, pin: "9753" })).status).toBe(400);
    const locked = await dev.call("POST", "/terminal/login", { userId: u.id, pin: "2468" });
    expect(locked.status).toBe(429);
    expect(locked.data.error.message).toContain("заблокирован");
    await db.user.update({ where: { id: u.id }, data: { posPinLockedUntil: new Date(Date.now() - 1000) } });
    expect((await dev.call("POST", "/terminal/login", { userId: u.id, pin: "2468" })).status).toBe(200);
    expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).posPinFailed).toBe(0);
  });

  it("кассир по PIN не может управлять кассами и пользователями", async () => {
    const t = await setupTerminal();
    const m = await cashier("OUTLET_MANAGER", "2468", t.outlet.id);
    const dev = t.device();
    await dev.call("POST", "/terminal/login", { userId: m.id, pin: "2468" });
    expect((await dev.call("GET", "/pos/terminals")).status).toBe(403);
    const other = await cashier("SELLER", "1357");
    expect((await dev.call("POST", "/pos/pin", { pin: "8642", userId: other.id })).status).toBe(403);
    expect((await dev.call("GET", "/users")).status).toBe(403);
  });

  it("новый вход на кассе завершает сессию предыдущего кассира", async () => {
    const t = await setupTerminal();
    const a = await cashier("SELLER", "2468");
    const b = await cashier("SELLER", "1357");
    const first = t.device();
    await first.call("POST", "/terminal/login", { userId: a.id, pin: "2468" });
    const second = t.device();
    await second.call("POST", "/terminal/login", { userId: b.id, pin: "1357" });
    expect((await first.call("GET", "/auth/me")).status).toBe(401);
    expect((await second.call("GET", "/auth/me")).data.user.id).toBe(b.id);
  });
});

describe("касса точки: блокировка и выход", () => {
  it("разблокировка после простоя — только PIN того же кассира", async () => {
    const t = await setupTerminal();
    const u = await cashier("SELLER", "2468");
    const dev = t.device();
    await dev.call("POST", "/terminal/login", { userId: u.id, pin: "2468" });
    expect((await dev.call("POST", "/terminal/unlock", { pin: "1357" })).status).toBe(400);
    expect((await dev.call("POST", "/terminal/unlock", { pin: "2468" })).status).toBe(200);
    // Вне кассы точки блокировки нет.
    expect((await owner.call("POST", "/terminal/unlock", { pin: "2468" })).status).toBe(403);
  });

  it("после Z-отчёта сотрудник выходит из системы, касса остаётся кассой", async () => {
    const t = await setupTerminal();
    const u = await cashier("SELLER", "2468");
    const dev = t.device();
    await dev.call("POST", "/terminal/login", { userId: u.id, pin: "2468" });
    const sh = await dev.call("POST", "/pos/shifts", { outletId: t.outlet.id, openingCashKop: 0 });
    expect(sh.status).toBe(201);
    const close = await dev.call("POST", `/pos/shifts/${sh.data.shift.id}/close`, { countedCashKop: 0 });
    expect(close.status).toBe(200);
    expect(close.data.loggedOut).toBe(true);
    expect(close.data.shift.status).toBe("CLOSED");
    expect(cookieValue(dev, "hos_session")).toBeNull();
    expect(cookieValue(dev, "hos_terminal")).toBeTruthy();
    expect((await dev.call("GET", "/auth/me")).status).toBe(401);
    expect((await dev.call("GET", "/terminal")).data.terminal.id).toBe(t.terminalId);
  });

  it("закрытие смены не на кассе точки — без выхода", async () => {
    const outlet = await db.outlet.create({ data: { legalEntityId: entityId, name: "Точка-обычная", city: "СПб", status: "OPEN" } });
    const seller = await userClient("OUTLET_MANAGER", { entities: [entityId], outletId: outlet.id });
    const sh = await seller.c.call("POST", "/pos/shifts", { outletId: outlet.id, openingCashKop: 0 });
    const close = await seller.c.call("POST", `/pos/shifts/${sh.data.shift.id}/close`, { countedCashKop: 0 });
    expect(close.data.loggedOut).toBe(false);
    expect((await seller.c.call("GET", "/auth/me")).status).toBe(200);
  });
});

describe("касса точки: вход руководителя и отключение", () => {
  it("по паролю на кассе входит только руководитель", async () => {
    const t = await setupTerminal();
    const seller = await userClient("SELLER", { entities: [entityId] });
    const mgr = await userClient("OUTLET_MANAGER", { entities: [entityId], outletId: t.outlet.id });
    const dev = t.device();
    const denied = await dev.call("POST", "/auth/login", { email: seller.user.email, password: PASSWORD });
    expect(denied.status).toBe(403);
    const ok = await dev.call("POST", "/auth/login", { email: mgr.user.email, password: PASSWORD });
    expect(ok.status).toBe(200);
    const me = await dev.call("GET", "/auth/me");
    expect(me.data.permissions).toContain("finance.request");
    const boot = await dev.call("GET", "/pos/bootstrap");
    expect(boot.data.cashierAuthenticated).toBe(true);
    expect(boot.data.terminal.pinSession).toBe(false);
    // Обычный вход с другого устройства не меняется.
    const elsewhere = client();
    expect((await elsewhere.call("POST", "/auth/login", { email: seller.user.email, password: PASSWORD })).status).toBe(200);
  });

  it("отключённая касса: сессии по PIN завершены, экран входа пуст", async () => {
    const t = await setupTerminal();
    const u = await cashier("SELLER", "2468");
    const dev = t.device();
    await dev.call("POST", "/terminal/login", { userId: u.id, pin: "2468" });
    expect((await t.admin.call("DELETE", `/pos/terminals/${t.terminalId}`)).status).toBe(200);
    expect((await dev.call("GET", "/auth/me")).status).toBe(401);
    expect((await dev.call("GET", "/terminal")).data.terminal).toBeNull();
  });

  it("кассир по PIN не выключает режим кассы ни кнопкой, ни прямым запросом", async () => {
    const t = await setupTerminal();
    const m = await cashier("OUTLET_MANAGER", "2468", t.outlet.id);
    const dev = t.device();
    await dev.call("POST", "/terminal/login", { userId: m.id, pin: "2468" });
    // Даже у управляющей вход по PIN не даёт прав на режим кассы.
    expect((await dev.call("DELETE", "/terminal")).status).toBe(401);
    expect((await dev.call("POST", "/terminal/off", {})).status).toBe(401);
    expect((await dev.call("POST", "/pos/terminals", { outletId: t.outlet.id })).status).toBe(403);
    expect((await dev.call("DELETE", `/pos/terminals/${t.terminalId}`)).status).toBe(403);
    expect((await dev.call("GET", "/pos/bootstrap")).data.canTerminals).toBe(false);
    // Выход кассира (смена кассира) возвращает на экран «Добро пожаловать», касса остаётся кассой.
    expect((await dev.call("POST", "/auth/logout")).status).toBe(200);
    expect((await dev.call("DELETE", "/terminal")).status).toBe(401);
    expect(cookieValue(dev, "hos_terminal")).toBeTruthy();
    expect((await t.device().call("GET", "/terminal")).data.terminal.id).toBe(t.terminalId);
  });

  it("без входа выключить нельзя; подтверждение паролем — только руководитель своего юрлица", async () => {
    const t = await setupTerminal();
    const dev = t.device();
    expect((await dev.call("DELETE", "/terminal")).status).toBe(401);
    const seller = await userClient("SELLER", { entities: [entityId] });
    expect((await dev.call("POST", "/terminal/off", { email: seller.user.email, password: PASSWORD })).status).toBe(403);
    const mgr = await userClient("OUTLET_MANAGER", { entities: [entityId], outletId: t.outlet.id });
    expect((await dev.call("POST", "/terminal/off", { email: mgr.user.email, password: "wrong-password" })).status).toBe(400);
    const otherEntity = await db.legalEntity.create({ data: { name: `ООО Чужое ${Math.random().toString(36).slice(2, 6)}`, inn: String(Date.now()).slice(-10) } });
    const foreign = await userClient("OUTLET_MANAGER", { entities: [otherEntity.id] });
    expect((await dev.call("POST", "/terminal/off", { email: foreign.user.email, password: PASSWORD })).status).toBe(403);
    expect((await t.device().call("GET", "/terminal")).data.terminal.id).toBe(t.terminalId);
    const ok = await dev.call("POST", "/terminal/off", { email: mgr.user.email, password: PASSWORD });
    expect(ok.status).toBe(200);
    expect(cookieValue(dev, "hos_terminal")).toBeNull();
    expect((await t.device().call("GET", "/terminal")).data.terminal).toBeNull();
  });

  it("руководитель, вошедший на кассе, выключает режим; вход поверх кассира завершает его сессию", async () => {
    const t = await setupTerminal();
    const u = await cashier("SELLER", "2468");
    const mgr = await userClient("OUTLET_MANAGER", { entities: [entityId], outletId: t.outlet.id });
    const dev = t.device();
    await dev.call("POST", "/terminal/login", { userId: u.id, pin: "2468" });
    const pinSession = await db.session.findFirstOrThrow({ where: { userId: u.id, terminalId: t.terminalId, revokedAt: null } });
    expect((await dev.call("POST", "/auth/login", { email: mgr.user.email, password: PASSWORD })).status).toBe(200);
    expect((await db.session.findUniqueOrThrow({ where: { id: pinSession.id } })).revokedAt).not.toBeNull();
    expect((await dev.call("GET", "/pos/bootstrap")).data.canTerminals).toBe(true);
    const r = await dev.call("DELETE", "/terminal");
    expect(r.status).toBe(200);
    expect(cookieValue(dev, "hos_terminal")).toBeNull();
    expect((await dev.call("GET", "/auth/me")).status).toBe(401);
    expect((await t.device().call("GET", "/terminal")).data.terminal).toBeNull();
  });

  it("управляющий (без настроек) может сделать браузер кассой", async () => {
    const outlet = await db.outlet.create({ data: { legalEntityId: entityId, name: "Точка-управляющий", city: "СПб", status: "OPEN" } });
    const mgr = await userClient("OUTLET_MANAGER", { entities: [entityId], outletId: outlet.id });
    expect((await mgr.c.call("POST", "/pos/terminals", { outletId: outlet.id })).status).toBe(201);
    // Список касс и чужие кассы — по-прежнему только в настройках.
    expect((await mgr.c.call("GET", "/pos/terminals")).status).toBe(403);
  });

  it("демо: правило то же — без входа нельзя, гость-владелец подтверждает паролем или входит как руководитель", async () => {
    const guestEmail = `guest-${Math.random().toString(36).slice(2, 7)}@demo.test`;
    process.env.DEMO_MODE = "1";
    process.env.DEMO_GUEST_EMAIL = guestEmail;
    try {
      const guest = await userClient("OWNER", { email: guestEmail });
      const t = await setupTerminal();
      const dev = t.device();
      expect((await dev.call("DELETE", "/terminal")).status).toBe(401);
      expect((await dev.call("POST", "/terminal/off", { email: guestEmail, password: PASSWORD })).status).toBe(200);
      expect((await t.device().call("GET", "/terminal")).data.terminal).toBeNull();
      // Второй путь: «Вход для руководителя» гостем, затем выключение.
      const t2 = await setupTerminal();
      const dev2 = t2.device();
      expect((await dev2.call("POST", "/auth/login", { email: guest.user.email, password: PASSWORD })).status).toBe(200);
      expect((await dev2.call("DELETE", "/terminal")).status).toBe(200);
      expect((await t2.device().call("GET", "/terminal")).data.terminal).toBeNull();
    } finally { delete process.env.DEMO_GUEST_EMAIL; }
  });

  it("демо-гость может сделать кассой свой браузер, но не трогает чужие кассы", async () => {
    const t = await setupTerminal();
    const guestEmail = `guest-${Math.random().toString(36).slice(2, 7)}@demo.test`;
    process.env.DEMO_MODE = "1";
    process.env.DEMO_GUEST_EMAIL = guestEmail;
    try {
      const guest = await userClient("OWNER", { email: guestEmail });
      expect((await guest.c.call("POST", "/pos/terminals", { outletId: t.outlet.id })).status).toBe(201);
      expect((await guest.c.call("DELETE", `/pos/terminals/${t.terminalId}`)).status).toBe(403);
      expect((await guest.c.call("PATCH", `/pos/terminals/${t.terminalId}`, { idleLockMin: 0 })).status).toBe(403);
      expect((await guest.c.call("DELETE", "/terminal")).status).toBe(200);
    } finally { delete process.env.DEMO_GUEST_EMAIL; }
  });
});

describe("касса в обычном кабинете — только руководителям", () => {
  it("продавец с телефона не открывает кассу и её API; на кассе точки по PIN — работает", async () => {
    const outlet = await db.outlet.create({ data: { legalEntityId: entityId, name: "Точка-кабинет", city: "СПб", status: "OPEN" } });
    const seller = await userClient("SELLER", { entities: [entityId] });
    const me = await seller.c.call("GET", "/auth/me");
    expect(me.data.permissions).not.toContain("pos.use");
    expect((await seller.c.call("GET", "/pos/bootstrap")).status).toBe(403);
    expect((await seller.c.call("POST", "/pos/shifts", { outletId: outlet.id, openingCashKop: 0 })).status).toBe(403);
    expect((await seller.c.call("GET", `/pos/insights?outletId=${outlet.id}`)).status).toBe(403);
    // Тот же сотрудник на кассе точки по PIN — касса доступна.
    const t = await setupTerminal();
    await db.user.update({ where: { id: seller.user.id }, data: { posPinHash: await hashPassword("2468") } });
    const dev = t.device();
    expect((await dev.call("POST", "/terminal/login", { userId: seller.user.id, pin: "2468" })).status).toBe(200);
    expect((await dev.call("GET", "/pos/bootstrap")).status).toBe(200);
  });

  it("владелец и управляющий открывают кассу в обычном кабинете", async () => {
    const mgr = await userClient("OUTLET_MANAGER", { entities: [entityId], outletId: (await db.outlet.findFirstOrThrow({ where: { legalEntityId: entityId } })).id });
    expect((await mgr.c.call("GET", "/pos/bootstrap")).status).toBe(200);
    expect((await owner.call("GET", "/pos/bootstrap")).status).toBe(200);
  });
});
