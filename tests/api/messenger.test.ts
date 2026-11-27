import { beforeAll, describe, expect, it } from "vitest";
import { ownerClient, userClient, type Client } from "../support/api";
import { db } from "@/server/db";
import { todayMsk } from "@/lib/dates";

let entityId: string;
let owner: Client;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52, 1, 2, 3]);

beforeAll(async () => {
  entityId = (await db.legalEntity.findFirstOrThrow()).id;
  owner = await ownerClient();
});

async function sync() {
  expect((await owner.call("POST", "/messenger/admin/sync")).status).toBe(200);
}
const announcementsId = async () => (await db.conversation.findUniqueOrThrow({ where: { autoKey: "announcements" } })).id;

describe("мессенджер: доступ и личные сообщения", () => {
  it("чужой личный чат не виден ни коллегам, ни модератору", async () => {
    const a = await userClient("SELLER", { entities: [entityId] });
    const b = await userClient("BAKER", { entities: [entityId] });
    const c = await userClient("SELLER", { entities: [entityId] });
    const admin = await userClient("ADMIN", { entities: [entityId] });
    const dm = await a.c.call("POST", "/messenger/direct", { userId: b.user.id });
    expect(dm.status).toBe(200);
    expect((await b.c.call("POST", "/messenger/direct", { userId: a.user.id })).data.id).toBe(dm.data.id);
    const sent = await a.c.call("POST", `/messenger/conversations/${dm.data.id}/messages`, { body: "Секретный рецепт закваски" });
    expect(sent.status).toBe(201);
    for (const x of [c.c, admin.c]) {
      expect((await x.call("GET", `/messenger/conversations/${dm.data.id}`)).status).toBe(404);
      expect((await x.call("GET", `/messenger/conversations/${dm.data.id}/messages`)).status).toBe(404);
      expect((await x.call("POST", `/messenger/conversations/${dm.data.id}/messages`, { body: "влезть" })).status).toBe(404);
      expect((await x.call("GET", "/messenger/search?q=закваски")).data).toHaveLength(0);
      expect((await x.call("DELETE", `/messenger/messages/${sent.data.id}`)).status).toBe(404);
    }
    expect((await b.c.call("GET", "/messenger/search?q=закваски")).data[0].id).toBe(sent.data.id);
  });

  it("непрочитанные и отметка прочтения", async () => {
    const a = await userClient("SELLER", { entities: [entityId] });
    const b = await userClient("STOREKEEPER", { entities: [entityId] });
    const { data: dm } = await a.c.call("POST", "/messenger/direct", { userId: b.user.id });
    for (const t of ["Привет", "Мука пришла?", "Жду накладную"]) await a.c.call("POST", `/messenger/conversations/${dm.id}/messages`, { body: t });
    const list = await b.c.call("GET", "/messenger/conversations");
    expect(list.data.find((x: { id: string }) => x.id === dm.id).unread).toBe(3);
    expect((await a.c.call("GET", "/messenger/conversations")).data.find((x: { id: string }) => x.id === dm.id).unread).toBe(0);
    const before = (await b.c.call("GET", "/messenger/unread")).data.total;
    expect(before).toBeGreaterThanOrEqual(3);
    expect((await b.c.call("POST", `/messenger/conversations/${dm.id}/read`)).status).toBe(200);
    expect((await b.c.call("GET", "/messenger/unread")).data.total).toBe(before - 3);
    const msgs = await a.c.call("GET", `/messenger/conversations/${dm.id}/messages`);
    expect(msgs.data.messages.every((m: { readBy: number }) => m.readBy === 1)).toBe(true);
    const notices = await b.c.call("GET", "/notifications");
    expect(notices.data.find((n: { id: string }) => n.id === "chat-unread")?.title ?? "").not.toContain(": 3");
  });

  it("правка — только автор, удаление — автор или модератор (мягкое)", async () => {
    const a = await userClient("SELLER", { entities: [entityId] });
    const b = await userClient("SELLER", { entities: [entityId] });
    const admin = await userClient("ADMIN", { entities: [entityId] });
    const g = await admin.c.call("POST", "/messenger/groups", { kind: "GROUP", title: "Тест-группа", memberIds: [a.user.id, b.user.id] });
    expect(g.status).toBe(201);
    const m = await a.c.call("POST", `/messenger/conversations/${g.data.id}/messages`, { body: "Опечатка" });
    expect((await b.c.call("PATCH", `/messenger/messages/${m.data.id}`, { body: "чужая правка" })).status).toBe(403);
    const ed = await a.c.call("PATCH", `/messenger/messages/${m.data.id}`, { body: "Исправлено" });
    expect(ed.status).toBe(200);
    expect(ed.data.editedAt).toBeTruthy();
    expect((await b.c.call("DELETE", `/messenger/messages/${m.data.id}`)).status).toBe(403);
    const reply = await b.c.call("POST", `/messenger/conversations/${g.data.id}/messages`, { body: "Ответ", replyToId: m.data.id });
    expect(reply.data.replyTo.body).toBe("Исправлено");
    expect((await admin.c.call("DELETE", `/messenger/messages/${m.data.id}`)).status).toBe(200);
    const list = await b.c.call("GET", `/messenger/conversations/${g.data.id}/messages`);
    const del = list.data.messages.find((x: { id: string }) => x.id === m.data.id);
    expect(del.deleted).toBe(true);
    expect(del.body).toBe("");
    expect(list.data.messages.find((x: { id: string }) => x.id === reply.data.id).replyTo.body).toBe("Сообщение удалено");
    expect((await b.c.call("POST", "/messenger/groups", { kind: "GROUP", title: "Своя", memberIds: [] })).status).toBe(403);
    expect((await db.auditLog.count({ where: { action: "message.moderated", entityId: m.data.id } }))).toBe(1);
  });

  it("закрепление: продавец в группе не может, администратор может", async () => {
    const a = await userClient("SELLER", { entities: [entityId] });
    const admin = await userClient("ADMIN", { entities: [entityId] });
    const g = await admin.c.call("POST", "/messenger/groups", { kind: "GROUP", title: "Закрепы", memberIds: [a.user.id] });
    const m = await a.c.call("POST", `/messenger/conversations/${g.data.id}/messages`, { body: "Код от склада у управляющего" });
    expect((await a.c.call("POST", `/messenger/messages/${m.data.id}/pin`, { pinned: true })).status).toBe(403);
    expect((await admin.c.call("POST", `/messenger/messages/${m.data.id}/pin`, { pinned: true })).status).toBe(200);
    const conv = await a.c.call("GET", `/messenger/conversations/${g.data.id}`);
    expect(conv.data.pinned.map((p: { id: string }) => p.id)).toContain(m.data.id);
    expect((await a.c.call("GET", `/messenger/search?q=склада&conversationId=${g.data.id}`)).data).toHaveLength(1);
  });
});

describe("мессенджер: автоматические чаты и объявления", () => {
  it("в объявления пишут только руководство и управляющие", async () => {
    const s = await userClient("SELLER", { entities: [entityId] });
    const mgr = await userClient("OUTLET_MANAGER", { entities: [entityId] });
    await sync();
    const id = await announcementsId();
    expect((await s.c.call("GET", `/messenger/conversations/${id}`)).data.can.post).toBe(false);
    expect((await s.c.call("POST", `/messenger/conversations/${id}/messages`, { body: "Можно уйти пораньше?" })).status).toBe(403);
    expect((await mgr.c.call("POST", `/messenger/conversations/${id}/messages`, { body: "Завтра санитарный день" })).status).toBe(201);
    const notices = await s.c.call("GET", "/notifications");
    expect(notices.data.some((n: { id: string }) => n.id === "chat-announcements")).toBe(true);
  });

  it("чат точки и смены собирается из карточки сотрудника и графика", async () => {
    const outlet = await db.outlet.create({ data: { legalEntityId: entityId, name: `Точка-${Date.now()}`, city: "Санкт-Петербург", status: "OPEN" } });
    const s = await userClient("SELLER", { entities: [entityId] });
    const other = await userClient("SELLER", { entities: [entityId] });
    const emp = await db.employee.create({ data: { legalEntityId: entityId, outletId: outlet.id, userId: s.user.id, fullName: "Продавец Точки", position: "Продавец" } });
    await db.shift.create({ data: { employeeId: emp.id, outletId: outlet.id, date: new Date(`${todayMsk()}T00:00:00.000Z`), startTime: "08:00", endTime: "20:00" } });
    await sync();
    const mine = (await s.c.call("GET", "/messenger/conversations")).data.map((x: { autoKey: string }) => x.autoKey);
    expect(mine).toContain(`outlet:${outlet.id}`);
    expect(mine).toContain(`shift:${outlet.id}:${todayMsk()}`);
    expect(mine).toContain("announcements");
    const theirs = (await other.c.call("GET", "/messenger/conversations")).data.map((x: { autoKey: string }) => x.autoKey);
    expect(theirs).not.toContain(`outlet:${outlet.id}`);
    // Перевод на другую точку снимает с чата точки.
    await db.employee.update({ where: { id: emp.id }, data: { outletId: null } });
    await sync();
    expect((await s.c.call("GET", "/messenger/conversations")).data.map((x: { autoKey: string }) => x.autoKey)).not.toContain(`outlet:${outlet.id}`);
  });

  it("заблокированный сотрудник теряет доступ, писать ему нельзя", async () => {
    const a = await userClient("SELLER", { entities: [entityId] });
    const b = await userClient("COURIER", { entities: [entityId] });
    const { data: dm } = await a.c.call("POST", "/messenger/direct", { userId: b.user.id });
    expect((await owner.call("PATCH", `/users/${b.user.id}`, { isActive: false })).status).toBe(200);
    expect((await b.c.call("GET", "/messenger/conversations")).status).toBe(401);
    expect((await a.c.call("POST", `/messenger/conversations/${dm.id}/messages`, { body: "Ты где?" })).status).toBe(403);
    expect((await a.c.call("POST", "/messenger/direct", { userId: b.user.id })).status).toBe(404);
    await sync();
    const ann = await announcementsId();
    expect(await db.conversationMember.findUnique({ where: { conversationId_userId: { conversationId: ann, userId: b.user.id } } })).toBeNull();
  });
});

describe("мессенджер: вложения", () => {
  it("фото и PDF по сигнатуре, лимиты, скачивание только участникам", async () => {
    const a = await userClient("SELLER", { entities: [entityId] });
    const b = await userClient("BAKER", { entities: [entityId] });
    const c = await userClient("BAKER", { entities: [entityId] });
    const { data: dm } = await a.c.call("POST", "/messenger/direct", { userId: b.user.id });
    const form = new FormData();
    form.append("body", "Фото витрины");
    form.append("files", new File([PNG], "витрина.png", { type: "image/png" }));
    const sent = await a.c.call("POST", `/messenger/conversations/${dm.id}/messages`, form);
    expect(sent.status).toBe(201);
    expect(sent.data.attachments[0].mimeType).toBe("image/png");
    const fileId = sent.data.attachments[0].id;
    const got = await b.c.call("GET", `/messenger/attachments/${fileId}`);
    expect(got.status).toBe(200);
    expect(got.res.headers.get("content-type")).toBe("image/png");
    expect((await c.c.call("GET", `/messenger/attachments/${fileId}`)).status).toBe(404);

    const fake = new FormData();
    fake.append("files", new File(["<html><script>alert(1)</script>"], "x.png", { type: "image/png" }));
    expect((await a.c.call("POST", `/messenger/conversations/${dm.id}/messages`, fake)).status).toBe(400);
    const big = new FormData();
    big.append("files", new File([new Uint8Array(10 * 1024 * 1024 + 1)], "big.pdf", { type: "application/pdf" }));
    expect((await a.c.call("POST", `/messenger/conversations/${dm.id}/messages`, big)).status).toBe(400);
    const many = new FormData();
    for (let i = 0; i < 6; i++) many.append("files", new File([PNG], `${i}.png`, { type: "image/png" }));
    expect((await a.c.call("POST", `/messenger/conversations/${dm.id}/messages`, many)).status).toBe(400);
    expect((await a.c.call("POST", `/messenger/conversations/${dm.id}/messages`, { body: "   " })).status).toBe(400);
    expect((await a.c.call("POST", `/messenger/conversations/${dm.id}/messages`, { body: "x".repeat(4001) })).status).toBe(400);
  });
});
