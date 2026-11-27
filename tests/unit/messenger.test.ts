import { describe, expect, it } from "vitest";
import {
  canDeleteMessage, canEditMessage, canPin, canPost, countUnread, desiredAutoChats, directKey, membershipDiff, readByCount, sniffMime,
  EDIT_WINDOW_MS, type SyncUser,
} from "@/lib/messenger";

const seller = { id: "s", role: "SELLER" as const, moderator: false };
const manager = { id: "m", role: "OUTLET_MANAGER" as const, moderator: false };
const admin = { id: "a", role: "ADMIN" as const, moderator: true };
const member = { role: "MEMBER" as const };

describe("мессенджер: кто может писать и закреплять", () => {
  it("в канал пишут руководство, управляющие и админы канала", () => {
    const ch = { kind: "CHANNEL" as const, archivedAt: null };
    expect(canPost(ch, member, seller)).toBe(false);
    expect(canPost(ch, { role: "ADMIN" }, seller)).toBe(true);
    expect(canPost(ch, member, manager)).toBe(true);
    expect(canPost(ch, member, admin)).toBe(true);
  });
  it("не участник и архив — только чтение или ничего", () => {
    expect(canPost({ kind: "GROUP", archivedAt: null }, null, admin)).toBe(false);
    expect(canPost({ kind: "GROUP", archivedAt: new Date() }, member, admin)).toBe(false);
    expect(canPost({ kind: "GROUP", archivedAt: null }, member, seller)).toBe(true);
  });
  it("в личный чат нельзя писать уволенному", () => {
    expect(canPost({ kind: "DIRECT", archivedAt: null }, member, seller, { peerActive: false })).toBe(false);
    expect(canPost({ kind: "DIRECT", archivedAt: null }, member, seller, { peerActive: true })).toBe(true);
  });
  it("закреп: в личке оба, в группе — управляющие и модераторы", () => {
    expect(canPin({ kind: "DIRECT", archivedAt: null }, member, seller)).toBe(true);
    expect(canPin({ kind: "GROUP", archivedAt: null }, member, seller)).toBe(false);
    expect(canPin({ kind: "GROUP", archivedAt: null }, member, manager)).toBe(true);
    expect(canPin({ kind: "GROUP", archivedAt: null }, null, admin)).toBe(false);
  });
});

describe("мессенджер: правка и удаление", () => {
  const now = Date.parse("2027-01-10T12:00:00Z");
  const mine = { authorId: "s", createdAt: new Date(now - 1000), deletedAt: null };
  it("править можно своё в течение суток", () => {
    expect(canEditMessage(mine, "s", now)).toBe(true);
    expect(canEditMessage(mine, "x", now)).toBe(false);
    expect(canEditMessage({ ...mine, createdAt: new Date(now - EDIT_WINDOW_MS - 1) }, "s", now)).toBe(false);
    expect(canEditMessage({ ...mine, deletedAt: new Date() }, "s", now)).toBe(false);
  });
  it("удалить: автор или модератор, повторно — нельзя", () => {
    expect(canDeleteMessage(mine, "s", false)).toBe(true);
    expect(canDeleteMessage(mine, "x", false)).toBe(false);
    expect(canDeleteMessage(mine, "x", true)).toBe(true);
    expect(canDeleteMessage({ ...mine, deletedAt: new Date() }, "x", true)).toBe(false);
  });
});

describe("мессенджер: непрочитанные и прочтение", () => {
  const t = (s: number) => new Date(Date.UTC(2027, 0, 1, 10, 0, s));
  const msgs = [
    { authorId: "a", createdAt: t(1), deletedAt: null },
    { authorId: "me", createdAt: t(2), deletedAt: null },
    { authorId: "a", createdAt: t(3), deletedAt: t(4) },
    { authorId: null, createdAt: t(5), deletedAt: null },
    { authorId: "b", createdAt: t(6), deletedAt: null },
  ];
  it("считает чужие неудалённые после отметки", () => {
    expect(countUnread(msgs, null, "me")).toBe(3);
    expect(countUnread(msgs, t(1), "me")).toBe(2);
    expect(countUnread(msgs, t(5), "me")).toBe(1);
    expect(countUnread(msgs, t(6), "me")).toBe(0);
  });
  it("прочитавшие — без автора", () => {
    const members = [{ userId: "me", lastReadAt: t(9) }, { userId: "a", lastReadAt: t(2) }, { userId: "b", lastReadAt: null }];
    expect(readByCount({ authorId: "me", createdAt: t(2) }, members)).toBe(1);
    expect(readByCount({ authorId: "me", createdAt: t(3) }, members)).toBe(0);
  });
  it("ключ личного чата не зависит от порядка", () => {
    expect(directKey("b", "a")).toBe(directKey("a", "b"));
  });
});

describe("мессенджер: автоматические чаты", () => {
  const u = (id: string, role: SyncUser["role"], outletId: string | null = null, extra: Partial<SyncUser> = {}): SyncUser => ({
    id, role, isActive: true, canChat: true, employee: outletId ? { outletId, status: "ACTIVE" } : null, ...extra,
  });
  const users = [
    u("own", "OWNER"), u("mgr", "OUTLET_MANAGER", "o1"), u("sel", "SELLER", "o1"), u("bak", "BAKER", "o2"),
    u("off", "SELLER", "o1", { isActive: false }), u("fired", "SELLER", "o1", { employee: { outletId: "o1", status: "FIRED" } }),
    u("deny", "COURIER", null, { canChat: false }),
  ];
  const outlets = [{ id: "o1", name: "Невский", status: "OPEN" }, { id: "o2", name: "Цех", status: "OPEN" }, { id: "o3", name: "Старая", status: "CLOSED" }];
  const chats = desiredAutoChats(users, outlets, [{ userId: "sel", outletId: "o1", date: "2027-01-10" }, { userId: "off", outletId: "o1", date: "2027-01-10" }, { userId: "bak", outletId: "o2", date: "2027-01-09" }], "2027-01-10");
  const by = (k: string) => chats.find((c) => c.autoKey === k);

  it("объявления — все работающие, писать — руководство и управляющие", () => {
    expect(by("announcements")!.userIds.sort()).toEqual(["bak", "mgr", "own", "sel"]);
    expect(by("announcements")!.admins.sort()).toEqual(["mgr", "own"]);
  });
  it("чат точки — сотрудники точки и руководство; закрытая точка без чата", () => {
    expect(by("outlet:o1")!.userIds.sort()).toEqual(["mgr", "own", "sel"]);
    expect(by("outlet:o2")!.userIds.sort()).toEqual(["bak", "own"]);
    expect(by("outlet:o3")).toBeUndefined();
  });
  it("отделы создаются только при наличии сотрудников отдела", () => {
    expect(by("dept:production")!.userIds.sort()).toEqual(["bak", "own"]);
    expect(by("dept:sales")!.userIds.sort()).toEqual(["mgr", "own", "sel"]);
    expect(by("dept:delivery")).toBeUndefined();
    expect(by("dept:finance")).toBeUndefined();
  });
  it("чат смены — только сегодняшний график и управляющий точки", () => {
    const shift = by("shift:o1:2027-01-10")!;
    expect(shift.title).toBe("Смена 10.01 · Невский");
    expect(shift.userIds.sort()).toEqual(["mgr", "sel"]);
    expect(by("shift:o2:2027-01-09")).toBeUndefined();
  });
  it("синхронизация снимает только автоматических участников", () => {
    const d = membershipDiff([{ userId: "a", auto: true }, { userId: "b", auto: false }, { userId: "c", auto: true }], ["c", "d"]);
    expect(d.add).toEqual(["d"]);
    expect(d.remove).toEqual(["a"]);
  });
});

describe("мессенджер: проверка файлов", () => {
  it("определяет тип по сигнатуре", () => {
    expect(sniffMime(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]))).toBe("application/pdf");
    expect(sniffMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]))).toBe("image/png");
    expect(sniffMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffMime(new TextEncoder().encode("<svg onload=alert(1)>"))).toBeNull();
  });
});
