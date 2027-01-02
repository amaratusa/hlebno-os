import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { db } from "@/server/db";
import { AppError, badRequest, unauthorized } from "@/server/errors";
import { hitStorefrontLimit } from "@/server/services/storefront-rate-limit";
import { issueSitePhoneSession } from "@/server/services/site-api";

const CHALLENGE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const MAX_ATTEMPTS = 5;
const DEFAULT_BOT_USERNAME = "ladno_agent";

export function getSiteTgBotUsername(): string {
  return (process.env.SITE_TG_BOT_USERNAME ?? DEFAULT_BOT_USERNAME).trim().replace(/^@/, "") || DEFAULT_BOT_USERNAME;
}

const DEFAULT_SUPPORT_BOT_USERNAME = "ladno_support_agent";

/** Бот поддержки ладно. (кнопки «Проблема с заказом» / «Поддержка»). */
export function getSiteSupportTgBotUsername(): string {
  return process.env.SITE_SUPPORT_TG_BOT_USERNAME?.trim().replace(/^@/, "") || DEFAULT_SUPPORT_BOT_USERNAME;
}

export function supportBotUrl(orderNumber?: number | string | null): string {
  const base = `https://t.me/${getSiteSupportTgBotUsername()}`;
  const n = orderNumber == null ? "" : String(orderNumber).trim();
  return n && /^[A-Za-z0-9_-]+$/.test(n) ? `${base}?start=order_${n}` : base;
}

export function isSiteTgBotTokenConfigured(): boolean {
  return Boolean(process.env.SITE_TG_BOT_TOKEN?.trim());
}

export function normalizeSitePhone(raw: string): string {
  const cleaned = String(raw ?? "").trim();
  if (!cleaned || !/^[+\d()\s-]+$/.test(cleaned)) {
    throw badRequest("Укажите телефон в формате +7");
  }
  let digits = cleaned.replace(/\D/g, "");
  if (digits.length === 10) {
    digits = "7" + digits;
  } else if (digits.length === 11 && digits.startsWith("8")) {
    digits = "7" + digits.slice(1);
  }
  if (!/^7\d{10}$/.test(digits)) {
    throw badRequest("Укажите телефон в формате +7");
  }
  return "+" + digits;
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function hashOtpCode(code: string): string {
  const salt = randomBytes(16).toString("hex");
  const digest = sha256Hex(`${salt}:${code}`);
  return `${salt}:${digest}`;
}

function verifyOtpCode(code: string, stored: string): boolean {
  const parts = stored.split(":");
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex || expectedHex.length !== 64) return false;
  const actualHex = sha256Hex(`${salt}:${code}`);
  try {
    return timingSafeEqual(Buffer.from(actualHex, "hex"), Buffer.from(expectedHex, "hex"));
  } catch {
    return false;
  }
}

function generateFourDigitCode(): string {
  return String(randomInt(1000, 10000));
}

function generateLinkToken(): string {
  return randomBytes(8).toString("hex"); // 16 hex chars
}

export function verifySiteTelegramWebhookSecret(headerValue: string | null): boolean {
  const expected = process.env.SITE_TG_WEBHOOK_SECRET?.trim();
  if (!expected || !headerValue) return false;
  const a = createHash("sha256").update(headerValue).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

async function answerSiteCallbackQuery(callbackQueryId: string, text?: string): Promise<void> {
  const token = process.env.SITE_TG_BOT_TOKEN?.trim() || process.env.LADNO_TG_BOT_TOKEN?.trim();
  if (!token || !callbackQueryId) return;
  try {
    await fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        callback_query_id: callbackQueryId,
        ...(text ? { text } : {}),
      }),
      signal: AbortSignal.timeout(5000),
    });
  } catch (err) {
    console.warn("[site-tg-auth] answerCallbackQuery failed:", err instanceof Error ? err.message : err);
  }
}

async function sendSiteTelegramMessage(
  chatId: string,
  text: string,
  replyMarkup?: Record<string, unknown>,
): Promise<{ ok: boolean; messageId?: number }> {
  const token = process.env.SITE_TG_BOT_TOKEN?.trim();
  if (!token) {
    console.warn("[site-tg-auth] SITE_TG_BOT_TOKEN is not configured");
    return { ok: false };
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: "HTML",
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      console.warn(`[site-tg-auth] sendMessage failed: HTTP ${res.status} ${body.slice(0, 200)}`);
      return { ok: false };
    }
    const data = (await res.json().catch(() => null)) as { result?: { message_id?: number } } | null;
    const messageId = typeof data?.result?.message_id === "number" ? data.result.message_id : undefined;
    return { ok: true, messageId };
  } catch (err) {
    console.warn("[site-tg-auth] sendMessage error:", err instanceof Error ? err.message : String(err));
    return { ok: false };
  }
}

export async function deleteSiteTelegramMessage(chatId: string, messageId: number): Promise<void> {
  const token = process.env.SITE_TG_BOT_TOKEN?.trim();
  if (!token || !chatId || !messageId) return;
  try {
    await fetch(`https://api.telegram.org/bot${token}/deleteMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, message_id: messageId }),
      signal: AbortSignal.timeout(5000),
    });
  } catch (err) {
    console.warn("[site-tg-auth] deleteMessage error:", err instanceof Error ? err.message : String(err));
  }
}

const SITE_LOGIN_URL = "https://hlebno-site-proto.vercel.app/login.html";
const SITE_CATALOG_URL = "https://hlebno-site-proto.vercel.app/catalog.html";

export async function finalizeTelegramAuthLogin(challenge: {
  telegramChatId?: string | null;
  telegramMessageId?: number | null;
  telegramPromptMessageId?: number | null;
}): Promise<void> {
  const chatId = challenge.telegramChatId?.trim();
  if (!chatId) return;
  const work = (async () => {
    const deletions: Promise<void>[] = [];
    if (challenge.telegramMessageId) deletions.push(deleteSiteTelegramMessage(chatId, challenge.telegramMessageId));
    if (challenge.telegramPromptMessageId) {
      deletions.push(deleteSiteTelegramMessage(chatId, challenge.telegramPromptMessageId));
    }
    await Promise.all(deletions);
    await sendSiteTelegramMessage(
      chatId,
      "Готово — вы вошли на сайт <b>ладно.</b> Сюда будут приходить статусы заказов и бонусы по карте <b>ладно.</b>",
      { inline_keyboard: [[{ text: "Открыть меню", url: SITE_CATALOG_URL }, { text: "Поддержка", url: supportBotUrl() }]] },
    );
  })();
  try {
    await Promise.race([work, new Promise<void>((resolve) => setTimeout(resolve, 6000))]);
  } catch (err) {
    console.warn("[site-tg-auth] finalize login error:", err instanceof Error ? err.message : String(err));
  }
}

function codeCopyKeyboard(code: string, linkToken?: string | null): Record<string, unknown> {
  const rows: Record<string, unknown>[][] = [];
  if (linkToken) {
    rows.push([{ text: "✅ Подтвердить вход на сайт", callback_data: `confirm_login:${linkToken}` }]);
  }
  rows.push([{ text: "Скопировать код", copy_text: { text: code } }]);
  return { inline_keyboard: rows };
}

function formatCodeMessage(code: string): string {
  return (
    `Вход на сайт <b>ладно.</b>\n\n` +
    `Нажмите «Подтвердить вход» ниже — сайт войдёт сам, или введите код:\n\n` +
    `<code>${code}</code>\n\n` +
    `Действует 5 минут. Никому не передавайте код.`
  );
}

const requestSchema = z.object({
  phone: z.string().trim().min(1, "Укажите телефон"),
  name: z.string().trim().max(80).optional().nullable(),
});

export async function requestSiteTelegramCode(raw: unknown) {
  const input = requestSchema.parse(raw);
  const phone = normalizeSitePhone(input.phone);

  const phoneBlocked = await hitStorefrontLimit(`site:tg-req-phone:${phone}`, 10, 900_000);
  if (phoneBlocked) {
    throw new AppError(429, "Слишком много запросов для этого номера. Подождите немного.");
  }

  const now = new Date();
  const expiresAt = new Date(now.getTime() + CHALLENGE_TTL_MS);
  const challengeId = randomUUID();
  const linkToken = generateLinkToken();
  const code = generateFourDigitCode();
  const codeHash = hashOtpCode(code);
  const botUsername = getSiteTgBotUsername();

  await db.storefrontChallenge.updateMany({
    where: { channel: "telegram", contact: phone, used: false },
    data: { used: true },
  });

  await db.storefrontChallenge.create({
    data: {
      id: challengeId,
      channel: "telegram",
      contact: phone,
      codeHash,
      linkToken,
      sentAt: null,
      expiresAt,
      attempts: 0,
      used: false,
    },
  });

  const link = await db.siteTelegramLink.findUnique({
    where: { phone },
    select: { telegramChatId: true },
  });

  const deepLink = `https://t.me/${botUsername}?start=login_${linkToken}`;

  if (link?.telegramChatId && isSiteTgBotTokenConfigured()) {
    const sent = await sendSiteTelegramMessage(link.telegramChatId, formatCodeMessage(code), codeCopyKeyboard(code, linkToken));
    if (sent.ok) {
      await db.storefrontChallenge.update({
        where: { id: challengeId },
        data: {
          sentAt: new Date(),
          telegramChatId: link.telegramChatId,
          telegramMessageId: sent.messageId ?? null,
        },
      });
      return {
        ok: true,
        mode: "sent" as const,
        challengeId,
        botUsername,
        deepLink,
        expiresInSec: Math.round(CHALLENGE_TTL_MS / 1000),
      };
    }
  }

  return {
    ok: true,
    mode: "link_required" as const,
    challengeId,
    botUsername,
    deepLink,
    expiresInSec: Math.round(CHALLENGE_TTL_MS / 1000),
  };
}

export async function getSiteTelegramStatus(challengeId: string) {
  const id = String(challengeId ?? "").trim();
  if (!id || id.length > 64) {
    throw badRequest("Укажите challengeId");
  }
  const ch = await db.storefrontChallenge.findUnique({
    where: { id },
    select: { channel: true, used: true, consentVersion: true, sentAt: true, expiresAt: true },
  });
  if (!ch || ch.channel !== "telegram") {
    return { ok: true, status: "expired" as const };
  }
  if (ch.used) {
    return { ok: true, status: ch.consentVersion === "verified" ? ("verified" as const) : ("expired" as const) };
  }
  const now = new Date();
  if (ch.expiresAt <= now) {
    return { ok: true, status: "expired" as const, expiresInSec: 0 };
  }
  const expiresInSec = Math.max(0, Math.ceil((ch.expiresAt.getTime() - now.getTime()) / 1000));
  if (ch.consentVersion === "confirmed") {
    return { ok: true, status: "confirmed" as const, expiresInSec };
  }
  if (ch.sentAt) {
    return { ok: true, status: "sent" as const, expiresInSec };
  }
  return { ok: true, status: "pending" as const, expiresInSec };
}

const verifySchema = z.object({
  phone: z.string().trim().min(1, "Укажите телефон"),
  code: z.string().trim().min(1, "Введите код").max(12),
  name: z.string().trim().max(80).optional().nullable(),
});

export async function verifySiteTelegramCode(raw: unknown) {
  const input = verifySchema.parse(raw);
  const phone = normalizeSitePhone(input.phone);
  const cleanCode = input.code.replace(/\s+/g, "");

  if (!/^\d{4}$/.test(cleanCode)) {
    throw unauthorized("Неверный код. Введите 4 цифры из Telegram.");
  }

  const now = new Date();
  const ch = await db.storefrontChallenge.findFirst({
    where: {
      channel: "telegram",
      contact: phone,
      used: false,
      expiresAt: { gt: now },
    },
    orderBy: { expiresAt: "desc" },
  });

  if (!ch || ch.attempts >= MAX_ATTEMPTS) {
    throw unauthorized("Код недействителен или истёк. Запросите новый код.");
  }

  const valid = verifyOtpCode(cleanCode, ch.codeHash);
  if (!valid) {
    await db.storefrontChallenge.updateMany({
      where: { id: ch.id, used: false, attempts: { lt: MAX_ATTEMPTS } },
      data: { attempts: { increment: 1 } },
    });
    throw unauthorized("Неверный код. Проверьте сообщение в Telegram.");
  }

  const consumed = await db.storefrontChallenge.updateMany({
    where: {
      id: ch.id,
      used: false,
      attempts: { lt: MAX_ATTEMPTS },
      expiresAt: { gt: now },
    },
    data: {
      used: true,
      consentVersion: "verified",
    },
  });

  if (consumed.count === 0) {
    throw unauthorized("Код уже использован или истёк. Запросите новый код.");
  }

  const cleanName = input.name?.trim() || "";
  const session = await issueSitePhoneSession(phone, cleanName);
  await finalizeTelegramAuthLogin(ch);
  return {
    ok: true,
    ...session,
  };
}

const claimSchema = z.object({
  challengeId: z.string().trim().min(1, "Укажите challengeId").max(64),
  phone: z.string().trim().min(1, "Укажите телефон"),
  name: z.string().trim().max(80).optional().nullable(),
});

export async function claimSiteTelegramSession(raw: unknown) {
  const input = claimSchema.parse(raw);
  const phone = normalizeSitePhone(input.phone);
  const now = new Date();

  const ch = await db.storefrontChallenge.findUnique({
    where: { id: input.challengeId },
  });

  if (!ch || ch.channel !== "telegram" || ch.contact !== phone) {
    throw unauthorized("Сессия входа не найдена. Запросите новую.");
  }
  if (ch.used || ch.expiresAt <= now || ch.consentVersion !== "confirmed") {
    throw unauthorized("Сессия входа истекла или ещё не подтверждена в Telegram.");
  }

  const consumed = await db.storefrontChallenge.updateMany({
    where: {
      id: ch.id,
      channel: "telegram",
      contact: phone,
      used: false,
      consentVersion: "confirmed",
      expiresAt: { gt: now },
    },
    data: {
      used: true,
      consentVersion: "verified",
    },
  });

  if (consumed.count === 0) {
    throw unauthorized("Сессия входа уже использована или истекла. Запросите новую.");
  }

  const cleanName = input.name?.trim() || "";
  const session = await issueSitePhoneSession(phone, cleanName);
  await finalizeTelegramAuthLogin(ch);
  return {
    ok: true,
    ...session,
  };
}

async function confirmChallengeInTelegram(challengeId: string, chatId: string, removeKeyboard: boolean): Promise<void> {
  const now = new Date();
  await db.storefrontChallenge.update({
    where: { id: challengeId },
    data: {
      consentVersion: "confirmed",
      sentAt: now,
      telegramChatId: chatId,
    },
  });
  if (removeKeyboard) {
    const cleanup = await sendSiteTelegramMessage(chatId, "Номер подтверждён ✅", { remove_keyboard: true });
    if (cleanup.ok && cleanup.messageId) await deleteSiteTelegramMessage(chatId, cleanup.messageId);
  }
  const sent = await sendSiteTelegramMessage(
    chatId,
    "Готово! Вход подтверждён — вернитесь на сайт <b>ладно.</b>",
    {
      inline_keyboard: [[{ text: "Вернуться на сайт", url: SITE_CATALOG_URL }, { text: "Поддержка", url: supportBotUrl() }]],
    },
  );
  if (sent.ok && sent.messageId) {
    await db.storefrontChallenge.update({
      where: { id: challengeId },
      data: { telegramChatId: chatId, telegramMessageId: sent.messageId },
    });
  }
}


type TelegramMessage = {
  chat?: { id?: number | string };
  from?: { id?: number | string; username?: string; first_name?: string };
  text?: string;
  contact?: { phone_number?: string; user_id?: number | string };
};

type TelegramCallbackQuery = {
  id?: string;
  from?: { id?: number | string; username?: string; first_name?: string };
  message?: { chat?: { id?: number | string }; message_id?: number };
  data?: string;
};

type TelegramUpdate = {
  message?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
};

const SHARE_CONTACT_KEYBOARD = {
  keyboard: [[{ text: "📱 Поделиться номером", request_contact: true }]],
  resize_keyboard: true,
  one_time_keyboard: true,
};

async function issueFreshCodeAndSend(challengeId: string, chatId: string, removeKeyboard: boolean): Promise<void> {
  const code = generateFourDigitCode();
  const codeHash = hashOtpCode(code);
  await db.storefrontChallenge.update({
    where: { id: challengeId },
    data: {
      codeHash,
      sentAt: new Date(),
      attempts: 0,
    },
  });
  if (removeKeyboard) {
    // Telegram can't combine remove_keyboard and inline_keyboard in one message:
    // send a short service message that removes the reply keyboard, then delete it.
    const cleanup = await sendSiteTelegramMessage(chatId, "Номер получен ✅", { remove_keyboard: true });
    if (cleanup.ok && cleanup.messageId) await deleteSiteTelegramMessage(chatId, cleanup.messageId);
  }
  const sent = await sendSiteTelegramMessage(
    chatId,
    formatCodeMessage(code),
    codeCopyKeyboard(code),
  );
  if (sent.ok) {
    await db.storefrontChallenge.update({
      where: { id: challengeId },
      data: { telegramChatId: chatId, telegramMessageId: sent.messageId ?? null },
    });
  }
}

const NO_SITE_REQUEST_TEXT =
  "Чтобы подтвердить номер, сначала введите его на сайте <b>ладно.</b> — после этого вернитесь сюда по кнопке.\n\n" +
  SITE_LOGIN_URL;

export async function handleSiteTelegramWebhook(rawUpdate: unknown): Promise<{ ok: true }> {
  if (!isSiteTgBotTokenConfigured()) {
    console.warn("[site-tg-auth] SITE_TG_BOT_TOKEN is not configured");
    return { ok: true };
  }

  const update = (rawUpdate && typeof rawUpdate === "object" ? rawUpdate : {}) as TelegramUpdate;

  // 0) Handle inline button callbacks (unsubscribe / subscribe to promo broadcasts)
  if (update.callback_query) {
    const cb = update.callback_query;
    const cbData = String(cb.data ?? "").trim();
    const cbChatId =
      cb.message?.chat?.id != null
        ? String(cb.message.chat.id)
        : cb.from?.id != null
          ? String(cb.from.id)
          : "";

    if (cbData.startsWith("confirm_login:") && cbChatId) {
      const token = cbData.slice("confirm_login:".length).trim();
      const nowCb = new Date();
      const link = await db.siteTelegramLink.findUnique({
        where: { telegramChatId: cbChatId },
        select: { phone: true },
      });
      const ch = token && link?.phone
        ? await db.storefrontChallenge.findFirst({
            where: { linkToken: token, channel: "telegram", contact: link.phone, used: false, expiresAt: { gt: nowCb } },
            select: { id: true },
          })
        : null;
      if (!ch) {
        if (cb.id) await answerSiteCallbackQuery(cb.id, "Ссылка устарела — запросите вход на сайте заново");
        return { ok: true };
      }
      if (cb.id) await answerSiteCallbackQuery(cb.id, "Вход подтверждён!");
      await confirmChallengeInTelegram(ch.id, cbChatId, false);
      return { ok: true };
    }

    if (cbData === "unsub_promo" && cbChatId) {
      await db.siteTelegramLink.updateMany({
        where: { telegramChatId: cbChatId },
        data: { marketingOptOut: true, marketingOptOutAt: new Date() },
      });
      if (cb.id) await answerSiteCallbackQuery(cb.id, "Вы отписались от акций");
      await sendSiteTelegramMessage(
        cbChatId,
        "Вы отписались от акций и рассылок <b>ладно.</b> Коды входа и уведомления по заказам продолжат приходить.\n\nВернуться можно командой /subscribe",
      );
      return { ok: true };
    }

    if (cbData === "sub_promo" && cbChatId) {
      await db.siteTelegramLink.updateMany({
        where: { telegramChatId: cbChatId },
        data: { marketingOptOut: false, marketingOptOutAt: null },
      });
      if (cb.id) await answerSiteCallbackQuery(cb.id, "Подписка на акции включена");
      await sendSiteTelegramMessage(
        cbChatId,
        "Вы снова подписаны на акции и рассылки <b>ладно.</b>\n\nОтписаться в любой момент можно командой /unsubscribe",
      );
      return { ok: true };
    }

    if (cb.id) await answerSiteCallbackQuery(cb.id);
    return { ok: true };
  }

  const msg = update.message;
  if (!msg || !msg.chat?.id || !msg.from?.id) {
    return { ok: true };
  }

  const chatId = String(msg.chat.id);
  const userId = String(msg.from.id);
  const username = msg.from.username ? String(msg.from.username).slice(0, 64) : null;
  const firstName = msg.from.first_name ? String(msg.from.first_name).slice(0, 80) : null;
  const now = new Date();

  // 1) Handle shared contact
  if (msg.contact) {
    const contactUserId = msg.contact.user_id != null ? String(msg.contact.user_id) : "";
    if (!contactUserId || contactUserId !== userId) {
      await sendSiteTelegramMessage(
        chatId,
        "Пожалуйста, поделитесь своим собственным номером телефона. " +
          "Если кнопки нет — сначала введите номер на сайте <b>ладно.</b>: " + SITE_LOGIN_URL,
        { remove_keyboard: true },
      );
      return { ok: true };
    }

    let phone: string;
    try {
      phone = normalizeSitePhone(String(msg.contact.phone_number ?? ""));
    } catch {
      await sendSiteTelegramMessage(
        chatId,
        "Сейчас поддерживаются только российские номера телефона (+7). Проверьте номер и попробуйте снова.",
        { remove_keyboard: true },
      );
      return { ok: true };
    }

    const existingChatLink = await db.siteTelegramLink.findUnique({
      where: { telegramChatId: chatId },
      select: { pendingLinkToken: true },
    });
    const pendingToken = existingChatLink?.pendingLinkToken ?? null;

    // Only accept a contact when the site has an active, unused, unexpired request for this phone.
    // If the chat opened a specific auth_<token>, the shared phone must match that request.
    let challenge: { id: string } | null = null;
    if (pendingToken) {
      challenge = await db.storefrontChallenge.findFirst({
        where: { linkToken: pendingToken, channel: "telegram", contact: phone, used: false, expiresAt: { gt: now } },
        select: { id: true },
      });
      if (!challenge) {
        const tokenCh = await db.storefrontChallenge.findFirst({
          where: { linkToken: pendingToken, channel: "telegram", used: false, expiresAt: { gt: now } },
          select: { id: true },
        });
        if (tokenCh) {
          // Active request exists for a different phone: refuse with clear message.
          await sendSiteTelegramMessage(
            chatId,
            "Этот номер не совпадает с номером, который вы указали на сайте <b>ладно.</b> Проверьте номер и запросите вход заново.",
            { remove_keyboard: true },
          );
          return { ok: true };
        }
      }
    }
    if (!challenge) {
      challenge = await db.storefrontChallenge.findFirst({
        where: { channel: "telegram", contact: phone, used: false, expiresAt: { gt: now } },
        orderBy: { expiresAt: "desc" },
        select: { id: true },
      });
    }

    if (!challenge) {
      await sendSiteTelegramMessage(chatId, NO_SITE_REQUEST_TEXT, { remove_keyboard: true });
      return { ok: true };
    }

    await db.$transaction(async (tx) => {
      await tx.siteTelegramLink.deleteMany({
        where: { phone, telegramChatId: { not: chatId } },
      });
      await tx.siteTelegramLink.upsert({
        where: { telegramChatId: chatId },
        create: {
          phone,
          telegramChatId: chatId,
          telegramUserId: userId,
          telegramUsername: username,
          telegramFirstName: firstName,
          pendingLinkToken: null,
        },
        update: {
          phone,
          telegramUserId: userId,
          telegramUsername: username,
          telegramFirstName: firstName,
          pendingLinkToken: null,
        },
      });
    });

    await confirmChallengeInTelegram(challenge.id, chatId, true);
    return { ok: true };
  }

  // 2) Handle /start, /start login_<nonce> or /start auth_<linkToken>
  const text = typeof msg.text === "string" ? msg.text.trim() : "";
  if (text.startsWith("/start")) {
    const match = text.match(/^\/start(?:@[A-Za-z0-9_]+)?(?:\s+(login|auth)_([a-f0-9]{16}))?/i);
    const startMode = match?.[1]?.toLowerCase() ?? null;
    const linkToken = match?.[2] ?? null;

    const existing = await db.siteTelegramLink.findUnique({
      where: { telegramChatId: chatId },
      select: { phone: true },
    });

    if (linkToken) {
      const ch = await db.storefrontChallenge.findFirst({
        where: {
          linkToken,
          channel: "telegram",
          used: false,
          expiresAt: { gt: now },
        },
        select: { id: true, contact: true },
      });

      if (existing?.phone && ch && existing.phone === ch.contact) {
        await db.siteTelegramLink.update({
          where: { telegramChatId: chatId },
          data: { telegramUsername: username, telegramFirstName: firstName, pendingLinkToken: null },
        });
        if (startMode === "login") {
          await confirmChallengeInTelegram(ch.id, chatId, true);
        } else {
          await issueFreshCodeAndSend(ch.id, chatId, true);
        }
        return { ok: true };
      }

      if (!ch) {
        await sendSiteTelegramMessage(
          chatId,
          "Эта ссылка для входа устарела или уже использована. Запросите новый код на сайте <b>ладно.</b>",
          { inline_keyboard: [[{ text: "Запросить новый код на сайте", url: SITE_LOGIN_URL }], [{ text: "Поддержка", url: supportBotUrl() }]] },
        );
        return { ok: true };
      }

      await db.siteTelegramLink.upsert({
        where: { telegramChatId: chatId },
        create: {
          phone: null,
          telegramChatId: chatId,
          telegramUserId: userId,
          telegramUsername: username,
          telegramFirstName: firstName,
          pendingLinkToken: linkToken,
        },
        update: {
          telegramUserId: userId,
          telegramUsername: username,
          telegramFirstName: firstName,
          pendingLinkToken: linkToken,
        },
      });

      const prompt = await sendSiteTelegramMessage(
        chatId,
        "Добро пожаловать в пекарню <b>ладно.</b>!\n\nНажмите кнопку ниже, чтобы поделиться номером телефона — мы сверим его и сразу подтвердим вход на сайт.",
        SHARE_CONTACT_KEYBOARD,
      );
      if (prompt.ok) {
        await db.storefrontChallenge.update({
          where: { id: ch.id },
          data: { telegramChatId: chatId, telegramPromptMessageId: prompt.messageId ?? null },
        });
      }
      return { ok: true };
    } else if (existing?.phone) {
      const activeCh = await db.storefrontChallenge.findFirst({
        where: {
          channel: "telegram",
          contact: existing.phone,
          used: false,
          expiresAt: { gt: now },
        },
        orderBy: { expiresAt: "desc" },
        select: { id: true },
      });
      if (activeCh) {
        await issueFreshCodeAndSend(activeCh.id, chatId, true);
        return { ok: true };
      }
    }

    // Plain /start: never offer "share contact" without an active request from the site.
    await sendSiteTelegramMessage(
      chatId,
      "Привет! Это бот пекарни <b>ладно.</b> Чтобы получить код входа, сначала введите свой номер телефона на сайте — потом вернитесь сюда по кнопке.",
      { inline_keyboard: [[{ text: "Войти на сайт ладно.", url: SITE_LOGIN_URL }, { text: "Поддержка", url: supportBotUrl() }]] },
    );
    return { ok: true };
  }

  // 3) Promo opt-out / opt-in text commands
  const cmd = text.split(/\s+/)[0]?.replace(/@[A-Za-z0-9_]+$/, "").toLowerCase();
  if (cmd === "/unsubscribe" || cmd === "/subscribe") {
    const optOut = cmd === "/unsubscribe";
    await db.siteTelegramLink.updateMany({
      where: { telegramChatId: chatId },
      data: { marketingOptOut: optOut, marketingOptOutAt: optOut ? new Date() : null },
    });
    await sendSiteTelegramMessage(
      chatId,
      optOut
        ? "Вы отписались от акций и рассылок <b>ладно.</b> Коды входа и уведомления по заказам продолжат приходить.\n\nВернуться можно командой /subscribe"
        : "Вы снова подписаны на акции и рассылки <b>ладно.</b>\n\nОтписаться в любой момент можно командой /unsubscribe",
    );
    return { ok: true };
  }

  return { ok: true };
}
