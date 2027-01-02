import { describe, expect, it, vi } from "vitest";

vi.mock("@/server/db", () => ({ db: {} }));

import {
  buildHeaderKeyboard,
  buildSupportTopicUrl,
  formatTicketHeaderText,
  isInfoCommand,
  parseOrderBindCommand,
  type TicketContext,
  type TicketRecord,
} from "@/server/site/support-bot";

const baseTicket: TicketRecord = {
  id: "tkt_1",
  number: 14,
  guestChatId: "123456789",
  guestUsername: "anna_k",
  guestName: "Анна",
  guestPhone: "+7 999 111-22-33",
  orderId: "ord_1",
  orderNumber: 105,
  groupChatId: "-1002223334445",
  topicId: 77,
  headerMessageId: 500,
  status: "OPEN",
  assignedByTgId: null,
  assignedByName: null,
};

describe("support-bot helpers", () => {
  it("parseOrderBindCommand parses /order variants", () => {
    expect(parseOrderBindCommand("/order 42")).toBe(42);
    expect(parseOrderBindCommand("/order_42")).toBe(42);
    expect(parseOrderBindCommand("/order@ladno_support_agent 108")).toBe(108);
    expect(parseOrderBindCommand("/order №108")).toBe(108);
    expect(parseOrderBindCommand("/order #7")).toBe(7);
    expect(parseOrderBindCommand("/order")).toBeNull();
    expect(parseOrderBindCommand("/order abc")).toBeNull();
    expect(parseOrderBindCommand("order 42")).toBeNull();
  });

  it("isInfoCommand recognizes /info", () => {
    expect(isInfoCommand("/info")).toBe(true);
    expect(isInfoCommand("/info@ladno_support_agent")).toBe(true);
    expect(isInfoCommand("/info please")).toBe(true);
    expect(isInfoCommand("/information")).toBe(false);
    expect(isInfoCommand("info")).toBe(false);
  });

  it("buildSupportTopicUrl formats supergroup topic URLs and rejects invalid chat IDs", () => {
    expect(buildSupportTopicUrl("-1001234567890", 55)).toBe("https://t.me/c/1234567890/55");
    expect(buildSupportTopicUrl("-123456789", 55)).toBeNull();
    expect(buildSupportTopicUrl("-1001234567890", 0)).toBeNull();
    expect(buildSupportTopicUrl(null, 55)).toBeNull();
  });
});

describe("formatTicketHeaderText & buildHeaderKeyboard", () => {
  it("renders full order context with customer profile, >8 items truncation and review", () => {
    const lines = Array.from({ length: 10 }, (_, idx) => ({
      name: `Круассан #${idx + 1}`,
      qtyMilli: (idx + 1) * 1000,
      packedQtyMilli: null,
      amountKop: BigInt(25000),
    }));

    const ctx: TicketContext = {
      siteLink: {
        phone: "+79991112233",
        telegramUsername: "anna_k",
        telegramFirstName: "Анна",
        createdAt: new Date("2026-12-01T10:00:00Z"),
      },
      customer: {
        id: "cust_1",
        name: "Анна Иванова",
        phone: "+7 (999) 111-22-33",
        email: "anna@example.com",
        bonusBalance: 320,
        totalSpentKop: BigInt(2100000),
        cardNumber: "LD-0042",
        ordersCount: 9,
        completedSpentKop: BigInt(2100000),
        firstOrderAt: new Date("2026-10-01T08:00:00Z"),
        lastOrderAt: new Date("2026-12-22T09:00:00Z"),
      },
      order: {
        id: "ord_1",
        number: 105,
        status: "DELIVERING",
        paymentStatus: "PAID",
        source: "SITE",
        isDelivery: true,
        address: "ул. Тверская, д. 12, кв. 5",
        recipientName: "Анна Иванова",
        recipientPhone: "+79991112233",
        comment: "Не звонить в домофон <тест>",
        totalKop: BigInt(185000),
        discountKop: BigInt(15000),
        deliveryFeeKop: BigInt(25000),
        bonusRedeemed: 100,
        prepaidKop: BigInt(185000),
        createdAt: new Date("2026-12-23T07:00:00Z"),
        updatedAt: new Date("2026-12-23T07:30:00Z"),
        dueAt: null,
        outletName: "ладно. Центр",
        customerId: "cust_1",
        deliveryStatus: "IN_TRANSIT",
        deliveryComment: "Код калитки 42",
        lines,
        payments: [
          {
            kind: "PREPAYMENT",
            amountKop: BigInt(185000),
            cashKop: BigInt(0),
            cardKop: BigInt(185000),
            sbpKop: BigInt(185000),
          },
        ],
        review: {
          score: 5,
          tags: ["Вкусно", "Вовремя"],
          comment: "Отличный хлеб!",
        },
      },
      recentOrders: [],
    };

    const html = formatTicketHeaderText(baseTicket, ctx, "https://hlebno-os-qa.vercel.app");
    expect(html).toContain("<b>Обращение #14</b>");
    expect(html).toContain("Анна Иванова");
    expect(html).toContain("Карта: Свой (LD-0042)");
    expect(html).toContain("Бонусы: 320 ₽");
    expect(html).toContain('href="https://hlebno-os-qa.vercel.app/orders/ord_1"');
    expect(html).toContain("телефон совпадает");
    expect(html).toContain("Точка: ладно. Центр · Доставка");
    expect(html).toContain("ул. Тверская, д. 12, кв. 5");
    expect(html).toContain("&lt;тест&gt;");
    expect(html).toContain("• Круассан #8 × 8");
    expect(html).toContain("• …и ещё 2");
    expect(html).toContain("скидка 150 ₽");
    expect(html).toContain("бонусами 100 ₽");
    expect(html).toContain("Оплата: Оплачен · СБП");
    expect(html).toContain("★★★★★ (5/5)");
    expect(html).toContain("Отличный хлеб!");

    const kb = buildHeaderKeyboard(baseTicket, ctx, "https://hlebno-os-qa.vercel.app");
    const flat = kb.inline_keyboard.flat();
    expect(flat.some((b) => "callback_data" in b && b.callback_data === "sup:refresh:tkt_1")).toBe(true);
    expect(flat.some((b) => "url" in b && b.url === "https://hlebno-os-qa.vercel.app/orders/ord_1")).toBe(true);
    expect(flat.some((b) => "url" in b && b.url.startsWith("https://hlebno-os-qa.vercel.app/customers?q="))).toBe(true);
    expect(flat.some((b) => "url" in b && b.url === "https://hlebno-os-qa.vercel.app/support")).toBe(true);
  });

  it("shows both TG author and order customer when profiles differ", () => {
    const ctx: TicketContext = {
      siteLink: {
        phone: "+79990001122",
        telegramUsername: "sergey_p",
        telegramFirstName: "Сергей",
        createdAt: new Date("2026-12-10T10:00:00Z"),
      },
      customer: {
        id: "cust_2",
        name: "Мария Смирнова",
        phone: "+79998887766",
        email: null,
        bonusBalance: 50,
        totalSpentKop: BigInt(500000),
        cardNumber: null,
        ordersCount: 2,
        completedSpentKop: BigInt(500000),
        firstOrderAt: null,
        lastOrderAt: null,
      },
      order: null,
      recentOrders: [],
    };

    const html = formatTicketHeaderText(
      { ...baseTicket, guestName: "Сергей", guestUsername: "sergey_p", guestPhone: "+79990001122", orderId: null, orderNumber: null },
      ctx,
      "https://hlebno-os-qa.vercel.app",
    );
    expect(html).toContain("Пишет в TG: Сергей (@sergey_p) · +79990001122");
    expect(html).toContain("Профиль заказа: <b>Мария Смирнова</b> · +79998887766");
  });

  it("renders up to 3 recent orders and /order N hint when no order is bound", () => {
    const ctx: TicketContext = {
      siteLink: null,
      customer: null,
      order: null,
      recentOrders: [
        { id: "o1", number: 201, status: "DONE", isDelivery: false, totalKop: BigInt(45000), createdAt: new Date("2026-12-22T10:00:00Z") },
        { id: "o2", number: 199, status: "READY", isDelivery: true, totalKop: BigInt(89000), createdAt: new Date("2026-12-20T12:00:00Z") },
        { id: "o3", number: 195, status: "CANCELLED", isDelivery: false, totalKop: BigInt(32000), createdAt: new Date("2026-12-18T14:00:00Z") },
      ],
    };

    const html = formatTicketHeaderText(
      { ...baseTicket, orderId: null, orderNumber: null },
      ctx,
      "https://hlebno-os-qa.vercel.app",
    );
    expect(html).toContain("Последние заказы гостя:");
    expect(html).toContain('href="https://hlebno-os-qa.vercel.app/orders/o1"');
    expect(html).toContain('href="https://hlebno-os-qa.vercel.app/orders/o2"');
    expect(html).toContain('href="https://hlebno-os-qa.vercel.app/orders/o3"');
    expect(html).toContain("<code>/order N</code>");
  });

  it("enforces Telegram 4096-character limit even on huge payloads", () => {
    const hugeLines = Array.from({ length: 8 }, (_, idx) => ({
      name: `Позиция ${idx + 1} ${"Очень длинное название ".repeat(20)}`,
      qtyMilli: 1000,
      packedQtyMilli: null,
      amountKop: BigInt(10000),
    }));

    const ctx: TicketContext = {
      siteLink: null,
      customer: null,
      order: {
        id: "ord_big",
        number: 999,
        status: "NEW",
        paymentStatus: "UNPAID",
        source: "SITE",
        isDelivery: true,
        address: "А".repeat(500),
        recipientName: "Тест",
        recipientPhone: "+79991112233",
        comment: "К".repeat(1000),
        totalKop: BigInt(100000),
        discountKop: BigInt(0),
        deliveryFeeKop: BigInt(0),
        bonusRedeemed: 0,
        prepaidKop: BigInt(0),
        createdAt: new Date("2026-12-23T07:00:00Z"),
        updatedAt: new Date("2026-12-23T07:00:00Z"),
        dueAt: null,
        outletName: "Точка",
        customerId: null,
        deliveryStatus: null,
        deliveryComment: "Д".repeat(1000),
        lines: hugeLines,
        payments: [],
        review: { score: 4, tags: ["Тест"], comment: "Р".repeat(1000) },
      },
      recentOrders: [],
    };

    const html = formatTicketHeaderText(baseTicket, ctx, "https://hlebno-os-qa.vercel.app");
    expect(html.length).toBeLessThanOrEqual(4096);
  });
});
