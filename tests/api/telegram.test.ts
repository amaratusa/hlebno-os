import { afterEach, describe, expect, it, vi } from "vitest";
import { ownerClient, userClient } from "../support/api";
import { db } from "@/server/db";
import { POST as webhook } from "@/app/api/telegram/webhook/route";

const env = {
  HLEBNO_TELEGRAM_ENABLED: "1",
  TELEGRAM_APPROVALS_BOT_TOKEN: "123456:synthetic-bot-token-test-only",
  TELEGRAM_APPROVALS_BOT_USERNAME: "SyntheticTestBot",
  TELEGRAM_APPROVALS_WEBHOOK_SECRET: "synthetic-webhook-secret-test-only",
  TELEGRAM_APPROVALS_OS_ORIGIN: "https://closed-test.example",
  DEMO_MODE: "0",
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Telegram: подпись не переносится из ОС", () => {
  it("привязка, фильтр точек, уникальная доставка, согласование и отключение", async () => {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    const sent: { chat_id: string; text: string; reply_markup?: { inline_keyboard: { url: string }[][] } }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, req: RequestInit) => {
      expect(url).toBe(`https://api.telegram.org/bot${env.TELEGRAM_APPROVALS_BOT_TOKEN}/sendMessage`);
      sent.push(JSON.parse(req.body as string));
      return Response.json({ ok: true });
    }));
    let serial = 700001;
    function command(chat: number, text: string, key = env.TELEGRAM_APPROVALS_WEBHOOK_SECRET, type = "private", updateId = serial++) {
      return webhook(new Request("https://closed-test.example/api/telegram/webhook", {
        method: "POST",
        headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": key },
        body: JSON.stringify({ update_id: updateId, message: {
          date: Math.floor(Date.now() / 1000), chat: { id: chat, type }, from: { id: chat, is_bot: false }, text,
        } }),
      }));
    }

    expect((await command(80001, "/link", "wrong-auth")).status).toBe(401);
    expect((await command(80001, "/link", env.TELEGRAM_APPROVALS_WEBHOOK_SECRET, "group")).status).toBe(204);
    expect(sent).toHaveLength(0);
    const a = await db.legalEntity.create({ data: { name: "Telegram · тест" } });
    const [pointA, pointB] = await Promise.all(["A", "B"].map(name => db.outlet.create({ data: { legalEntityId: a.id, name, city: "Тест" } })));
    const warehouse = await db.warehouse.create({ data: { legalEntityId: a.id, outletId: pointA.id, name: "Тестовый склад" } });
    const supplier = await db.supplier.create({ data: { name: "Синтетический поставщик" } });
    const order = await db.purchaseOrder.create({ data: { legalEntityId: a.id, warehouseId: warehouse.id, supplierId: supplier.id, date: new Date() } });
    const owner = await ownerClient();
    const [managerA, managerB, keeper] = await Promise.all([
      userClient("OUTLET_MANAGER", { entities: [a.id] }),
      userClient("OUTLET_MANAGER", { entities: [a.id] }),
      userClient("STOREKEEPER", { entities: [a.id] }),
    ]);
    for (const [manager, outlet] of [[managerA, pointA], [managerB, pointB]] as const) {
      await db.employee.create({ data: { userId: manager.user.id, fullName: manager.user.name, position: "Управляющий", outletId: outlet.id, legalEntityId: a.id } });
      await db.userPermission.create({ data: { userId: manager.user.id, permission: "purchasing.approve", effect: "ALLOW" } });
    }

    async function codeFor(chat: number) {
      expect((await command(chat, "/link")).status).toBe(204);
      const code = sent.at(-1)?.text.match(/\n([A-Za-z0-9_-]{24})\n/)?.[1];
      expect(code).toBeDefined();
      const saved = await db.telegramPairCode.findUniqueOrThrow({ where: { chatId: String(chat) } });
      expect(saved.codeHash).not.toContain(code!);
      return code!;
    }
    const code = await codeFor(80001);
    expect((await keeper.c.call("POST", "/me/telegram", { code })).status).toBe(403);
    expect((await managerA.c.call("POST", "/me/telegram", { code })).status).toBe(200);
    expect((await owner.call("POST", "/me/telegram", { code })).status).toBe(400);
    expect((await managerB.c.call("POST", "/me/telegram", { code: await codeFor(80002) })).status).toBe(200);
    const expired = await codeFor(80003);
    await db.telegramPairCode.update({ where: { chatId: "80003" }, data: { expiresAt: new Date(0) } });
    expect((await owner.call("POST", "/me/telegram", { code: expired })).status).toBe(400);

    const path = `/purchase-orders/${order.id}`;
    expect((await managerB.c.call("POST", `${path}/telegram-review`)).status).toBe(403);
    expect((await keeper.c.call("POST", `${path}/approve`)).status).toBe(403);
    expect((await managerB.c.call("POST", `${path}/approve`)).status).toBe(403);
    sent.length = 0;
    const queued = await keeper.c.call("POST", `${path}/telegram-review`);
    expect(queued.status).toBe(200);
    expect(queued.data).toMatchObject({ eligible: 1, sent: 1, uncertain: 0 });
    expect(sent.map((s) => s.chat_id)).toEqual(["80001"]);
    expect(sent[0].text).not.toContain(supplier.name);
    const button = new URL(sent[0].reply_markup!.inline_keyboard[0][0].url);
    expect(button.origin).toBe(env.TELEGRAM_APPROVALS_OS_ORIGIN);
    expect(button.pathname).toBe("/login");
    expect(button.searchParams.get("next")).toBe(`/purchasing/${order.id}`);
    expect((await db.purchaseOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("DRAFT");
    expect((await keeper.c.call("POST", `${path}/telegram-review`)).data).toMatchObject({ sent: 0, alreadyRequested: 1 });
    expect(sent).toHaveLength(1);
    expect((await command(80001, "/pending")).status).toBe(204);
    expect(sent.at(-1)?.reply_markup?.inline_keyboard).toHaveLength(1);
    expect((await command(80002, "/pending")).status).toBe(204);
    expect(sent.at(-1)?.reply_markup).toBeUndefined();

    const approval = await managerA.c.call("POST", `${path}/approve`);
    expect(approval.status).toBe(200);
    expect(approval.data.status).toBe("APPROVED");
    expect((await command(80001, "/done")).status).toBe(204);
    expect(sent.at(-1)?.reply_markup?.inline_keyboard).toHaveLength(1);
    expect((await command(80002, "/done")).status).toBe(204);
    expect(sent.at(-1)?.reply_markup).toBeUndefined();
    expect((await command(80001, "/pending")).status).toBe(204);
    expect(sent.at(-1)?.reply_markup).toBeUndefined();
    expect((await keeper.c.call("POST", `${path}/telegram-review`)).status).toBe(409);
    expect((await command(80001, "/unlink")).status).toBe(204);
    expect(await db.telegramLink.findUnique({ where: { chatId: "80001" } })).toBeNull();
    expect((await managerB.c.call("DELETE", "/me/telegram")).status).toBe(200);
    expect(await db.telegramLink.findUnique({ where: { chatId: "80002" } })).toBeNull();
  });
});
