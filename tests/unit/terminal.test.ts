import { describe, expect, it } from "vitest";
import { msUntilIdleLock, posNav, shouldIdleLock } from "@/lib/pos/terminal";
import { pinSessionPermissions, resolvePermissions } from "@/server/auth/permissions";

describe("касса точки: блокировка при простое", () => {
  const t0 = 1_000_000;
  it("блокирует ровно по истечении заданных минут", () => {
    expect(shouldIdleLock(t0, t0 + 4 * 60_000 + 59_000, 5)).toBe(false);
    expect(shouldIdleLock(t0, t0 + 5 * 60_000, 5)).toBe(true);
    expect(shouldIdleLock(t0, t0 + 61_000, 1)).toBe(true);
  });
  it("0 минут — блокировка выключена", () => {
    expect(shouldIdleLock(t0, t0 + 10 * 3600_000, 0)).toBe(false);
    expect(msUntilIdleLock(t0, t0, 0)).toBeNull();
  });
  it("остаток до блокировки не уходит в минус", () => {
    expect(msUntilIdleLock(t0, t0 + 60_000, 5)).toBe(4 * 60_000);
    expect(msUntilIdleLock(t0, t0 + 10 * 60_000, 5)).toBe(0);
  });
});

describe("касса точки: права входа по PIN", () => {
  it("продавец по PIN: касса, мессенджер, свои задачи — без лишнего", () => {
    const p = pinSessionPermissions(resolvePermissions("SELLER", []));
    expect(p.has("pos.use")).toBe(true);
    expect(p.has("messenger.use")).toBe(true);
    expect(p.has("tasks.view")).toBe(true);
    expect(p.has("tasks.edit")).toBe(false);
  });
  it("управляющая по PIN не получает финансы, пользователей и настройки", () => {
    const full = resolvePermissions("OUTLET_MANAGER", []);
    const p = pinSessionPermissions(full);
    expect(p.has("pos.approve")).toBe(true);
    expect(full.has("finance.request")).toBe(true);
    for (const x of ["finance.request", "finance.view", "users.manage", "settings.manage", "integrations.manage", "staff.edit", "purchasing.edit"] as const) expect(p.has(x)).toBe(false);
  });
  it("итоги точки в помощнике — у руководителей, не у продавца и системного администратора", () => {
    expect(resolvePermissions("SELLER", []).has("pos.outletStats")).toBe(false);
    expect(pinSessionPermissions(resolvePermissions("SELLER", [])).has("pos.outletStats")).toBe(false);
    expect(pinSessionPermissions(resolvePermissions("OUTLET_MANAGER", [])).has("pos.outletStats")).toBe(true);
    expect(resolvePermissions("OWNER", []).has("pos.outletStats")).toBe(true);
    expect(resolvePermissions("CEO", []).has("pos.outletStats")).toBe(true);
    expect(resolvePermissions("ADMIN", []).has("pos.outletStats")).toBe(false);
  });
  it("разделы «Ещё» — только по правам", () => {
    const seller = posNav(pinSessionPermissions(resolvePermissions("SELLER", [])));
    expect(seller.messenger && seller.tasks).toBe(true);
    const keys = seller.more.map((m) => m.key);
    expect(keys).toContain("writeoffs");
    expect(keys).toContain("receipts");
    expect(keys).not.toContain("stock");
    expect(keys).not.toContain("schedule");
    const courier = posNav(resolvePermissions("COURIER", []));
    expect(courier.more.map((s) => s.key)).toEqual(["earnings"]);
  });
});

describe("разделы для кассира по PIN", () => {
  it("касса и шторки — можно, кабинет и настройки — нет", async () => {
    const { isPinAllowedPath } = await import("@/lib/pos/terminal");
    for (const p of ["/pos", "/messenger", "/messenger/abc", "/tasks", "/sales/receipts", "/warehouse/write-offs", "/customers/1?x=1", "/terminal"]) expect(isPinAllowedPath(p)).toBe(true);
    for (const p of ["/", "/settings", "/settings/terminals", "/users", "/finance", "/login", "/posx", "/messengers", "", null]) expect(isPinAllowedPath(p)).toBe(false);
  });
});
