import { db } from "@/server/db";
import { supportBotUrl } from "@/server/site/telegram-auth";

/**
 * Живой статус заказа в @ladno_agent: одно сообщение на заказ, которое при смене статуса
 * редактируется на месте (editMessageText). Сбой Telegram никогда не ломает оформление, кассу или KDS.
 */
const SITE_BASE_URL = (process.env.SITE_ORIGIN?.trim() || "https://hlebno-site-proto.vercel.app").replace(/\/+$/, "");
const TG_TIMEOUT_MS = 6000;

function botToken(): string | null {
  return process.env.SITE_TG_BOT_TOKEN?.trim() || process.env.LADNO_TG_BOT_TOKEN?.trim() || null;
}

type OrderForTg = {
  id: string;
  number: number;
  status: string;
  isDelivery: boolean;
  totalKop: bigint;
  recipientPhone: string | null;
  deliverySimulation: boolean;
  telegramChatId: string | null;
  telegramMessageId: number | null;
};

const STEPS_PICKUP = ["Принят", "Готовится", "Готов к выдаче", "Выдан"];
const STEPS_DELIVERY = ["Принят", "Готовится", "В пути", "Доставлен"];

function stageIndex(status: string): number {
  switch (status) {
    case "NEW":
    case "CONFIRMED":
      return 0;
    case "IN_PRODUCTION":
      return 1;
    case "READY":
    case "DELIVERING":
      return 2;
    case "DONE":
      return 3;
    default:
      return -1;
  }
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function orderStatusLabel(status: string, isDelivery: boolean): string {
  if (status === "CANCELLED") return "Отменён";
  if (status === "NEW") return "Принят";
  if (status === "CONFIRMED") return "Подтверждён";
  if (status === "IN_PRODUCTION") return "Готовится";
  if (status === "READY") return isDelivery ? "Собран, ждёт курьера" : "Готов к выдаче";
  if (status === "DELIVERING") return "Передан курьеру — в пути";
  if (status === "DONE") return isDelivery ? "Доставлен" : "Выдан";
  return status;
}

function rub(kop: bigint): string {
  const v = Number(kop) / 100;
  return v.toLocaleString("ru-RU", { maximumFractionDigits: 2 }).replace(/\u00a0/g, " ") + " ₽";
}

function mskTime(d = new Date()): string {
  return d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" });
}

export function formatOrderTelegramMessage(o: Pick<OrderForTg, "number" | "status" | "isDelivery" | "totalKop">, now = new Date()): string {
  const lines = [`<b>Заказ №${o.number} · ладно.</b>`, ""];
  const label = orderStatusLabel(o.status, o.isDelivery);
  const emoji = o.status === "CANCELLED" ? "✖️" : o.status === "DONE" ? "✅" : o.status === "READY" || o.status === "DELIVERING" ? "🛍" : o.status === "IN_PRODUCTION" ? "👩‍🍳" : "🧾";
  lines.push(`${emoji} <b>${esc(label)}</b>`);
  const idx = stageIndex(o.status);
  if (idx >= 0) {
    const steps = o.isDelivery ? STEPS_DELIVERY : STEPS_PICKUP;
    lines.push(steps.map((s, i) => (i < idx || (i === idx && o.status === "DONE") ? `✓ ${s}` : i === idx ? `● <b>${s}</b>` : `○ ${s}`)).join(" · "));
  }
  lines.push("", `${o.isDelivery ? "Доставка" : "Самовывоз"} · ${rub(o.totalKop)}`);
  lines.push(`<i>Обновлено в ${mskTime(now)} (МСК)</i>`);
  return lines.join("\n");
}

function keyboard(orderId: string, orderNumber: number) {
  return {
    inline_keyboard: [
      [{ text: "Открыть заказ", url: `${SITE_BASE_URL}/order.html?id=${encodeURIComponent(orderId)}` }],
      [{ text: "Проблема с заказом", url: supportBotUrl(orderNumber) }],
    ],
  };
}

async function tg(method: string, payload: Record<string, unknown>): Promise<{ ok: boolean; description?: string; result?: { message_id?: number } }> {
  const token = botToken();
  if (!token) return { ok: false, description: "no token" };
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(TG_TIMEOUT_MS),
  });
  return (await res.json().catch(() => ({ ok: false, description: `HTTP ${res.status}` }))) as { ok: boolean; description?: string; result?: { message_id?: number } };
}

const ORDER_TG_SELECT = {
  id: true, number: true, status: true, isDelivery: true, totalKop: true, recipientPhone: true,
  deliverySimulation: true, telegramChatId: true, telegramMessageId: true,
} as const;

async function findChatForPhone(phone: string | null): Promise<string | null> {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "").replace(/^8(?=\d{10}$)/, "7");
  if (!/^7\d{10}$/.test(digits)) return null;
  const link = await db.siteTelegramLink.findUnique({ where: { phone: "+" + digits }, select: { telegramChatId: true } });
  return link?.telegramChatId ?? null;
}

/**
 * Отправить (если ещё не было) или обновить на месте сообщение со статусом заказа.
 * Никогда не бросает исключений.
 */
export async function syncOrderTelegramStatus(orderId: string): Promise<void> {
  try {
    if (!botToken()) return;
    const o = (await db.order.findUnique({ where: { id: orderId }, select: ORDER_TG_SELECT })) as OrderForTg | null;
    if (!o || o.deliverySimulation) return;
    const text = formatOrderTelegramMessage(o);
    const reply_markup = keyboard(o.id, o.number);

    if (o.telegramChatId && o.telegramMessageId) {
      const r = await tg("editMessageText", { chat_id: o.telegramChatId, message_id: o.telegramMessageId, text, parse_mode: "HTML", reply_markup, link_preview_options: { is_disabled: true } });
      if (r.ok || /message is not modified/i.test(r.description ?? "")) return;
      // Сообщение удалено гостем или слишком старое — не плодим новые, просто логируем.
      console.warn("[order-tg] editMessageText failed:", r.description);
      return;
    }

    const chatId = await findChatForPhone(o.recipientPhone);
    if (!chatId) return;
    const r = await tg("sendMessage", { chat_id: chatId, text, parse_mode: "HTML", reply_markup, link_preview_options: { is_disabled: true } });
    const messageId = r.result?.message_id;
    if (!r.ok || !messageId) {
      console.warn("[order-tg] sendMessage failed:", r.description);
      return;
    }
    // Сохраняем, только если параллельный вызов ещё не успел привязать своё сообщение.
    const saved = await db.order.updateMany({ where: { id: o.id, telegramMessageId: null }, data: { telegramChatId: chatId, telegramMessageId: messageId } });
    if (!saved.count) await tg("deleteMessage", { chat_id: chatId, message_id: messageId }).catch(() => undefined);
  } catch (e) {
    console.warn("[order-tg] sync failed:", e instanceof Error ? e.message : String(e));
  }
}
