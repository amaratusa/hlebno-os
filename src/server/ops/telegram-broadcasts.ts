import "server-only";
import { z } from "zod";
import { db } from "@/server/db";
import type { AuthCtx } from "@/server/auth/context";
import { computeLoyaltyTier } from "@/server/services/site-api";
import { getOwnerAlertsConfig } from "@/server/ops/owner-alerts";
import { Prisma } from "@/generated/prisma/client";

export type AudienceType = "ALL" | "TIER" | "INACTIVE_DAYS";
export type LoyaltyTierName = "Старт" | "Свой" | "Про";

export interface AudienceFilter {
  tier?: LoyaltyTierName;
  days?: number;
}

const DEFAULT_BOT_USERNAME = "ladno_agent";

export function resolveBroadcastBotToken(): string | null {
  const token = process.env.SITE_TG_BOT_TOKEN?.trim() || process.env.LADNO_TG_BOT_TOKEN?.trim() || "";
  return token || null;
}

export function getBroadcastBotUsername(): string {
  return (process.env.SITE_TG_BOT_USERNAME ?? DEFAULT_BOT_USERNAME).trim().replace(/^@/, "") || DEFAULT_BOT_USERNAME;
}

function normalizePhoneDigits(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let digits = raw.replace(/\D/g, "");
  if (digits.length === 10) digits = "7" + digits;
  else if (digits.length === 11 && digits.startsWith("8")) digits = "7" + digits.slice(1);
  return digits.length === 11 && digits.startsWith("7") ? digits : null;
}

function maskPhone(phone: string | null | undefined, chatId: string): string {
  const d = normalizePhoneDigits(phone);
  if (!d) {
    const tail = chatId.slice(-4);
    return `Telegram #***${tail}`;
  }
  return `+7 (${d.slice(1, 4)}) ***-**-${d.slice(9, 11)}`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function isValidHttpsUrl(val: string): boolean {
  try {
    const u = new URL(val);
    return u.protocol === "https:";
  } catch {
    return false;
  }
}

export const audienceInputSchema = z.object({
  audienceType: z.enum(["ALL", "TIER", "INACTIVE_DAYS"]).default("ALL"),
  audienceFilter: z
    .object({
      tier: z.enum(["Старт", "Свой", "Про"]).optional(),
      days: z.coerce.number().int().min(1).max(365).optional(),
    })
    .optional()
    .nullable(),
});

export const broadcastInputSchema = z
  .object({
    title: z.string().trim().min(1, "Укажите название кампании").max(120, "Название не длиннее 120 символов"),
    body: z.string().trim().min(1, "Введите текст сообщения").max(3500, "Текст не длиннее 3500 символов"),
    imageUrl: z
      .string()
      .trim()
      .optional()
      .nullable()
      .transform((v) => (v && v.length > 0 ? v : null))
      .refine((v) => v === null || isValidHttpsUrl(v), "URL картинки должен начинаться с https://"),
    buttonLabel: z
      .string()
      .trim()
      .max(64, "Текст кнопки не длиннее 64 символов")
      .optional()
      .nullable()
      .transform((v) => (v && v.length > 0 ? v : null)),
    buttonUrl: z
      .string()
      .trim()
      .optional()
      .nullable()
      .transform((v) => (v && v.length > 0 ? v : null))
      .refine((v) => v === null || isValidHttpsUrl(v), "Ссылка кнопки должна начинаться с https://"),
    audienceType: z.enum(["ALL", "TIER", "INACTIVE_DAYS"]).default("ALL"),
    audienceFilter: z
      .object({
        tier: z.enum(["Старт", "Свой", "Про"]).optional(),
        days: z.coerce.number().int().min(1).max(365).optional(),
      })
      .optional()
      .nullable(),
  })
  .refine(
    (d) => (d.buttonLabel === null && d.buttonUrl === null) || (d.buttonLabel !== null && d.buttonUrl !== null),
    { message: "Для кнопки укажите и текст, и https:// ссылку (или оставьте оба поля пустыми)", path: ["buttonUrl"] },
  );

export type BroadcastInput = z.infer<typeof broadcastInputSchema>;

function normalizeAudienceFilter(type: AudienceType, raw: AudienceFilter | null | undefined): AudienceFilter | null {
  if (type === "TIER") {
    const tier = raw?.tier && ["Старт", "Свой", "Про"].includes(raw.tier) ? raw.tier : "Старт";
    return { tier };
  }
  if (type === "INACTIVE_DAYS") {
    const days = typeof raw?.days === "number" && Number.isFinite(raw.days) ? Math.max(1, Math.min(365, Math.round(raw.days))) : 14;
    return { days };
  }
  return null;
}

interface EnrichedSubscriber {
  id: string;
  phone: string | null;
  telegramChatId: string;
  marketingOptOut: boolean;
  tier: LoyaltyTierName;
  lastOrderAt: Date | null;
}

async function loadEnrichedSubscribers(): Promise<EnrichedSubscriber[]> {
  const [links, customers] = await Promise.all([
    db.siteTelegramLink.findMany({
      select: {
        id: true,
        phone: true,
        telegramChatId: true,
        marketingOptOut: true,
      },
      orderBy: { createdAt: "desc" },
    }),
    db.customer.findMany({
      where: { phone: { not: null } },
      select: {
        phone: true,
        totalSpentKop: true,
        orders: {
          where: { status: { not: "CANCELLED" } },
          select: { createdAt: true },
          orderBy: { createdAt: "desc" },
          take: 1,
        },
      },
    }),
  ]);

  const byPhone = new Map<string, { totalSpentKop: bigint; lastOrderAt: Date | null }>();
  for (const c of customers) {
    const key = normalizePhoneDigits(c.phone);
    if (!key) continue;
    const lastOrderAt = c.orders[0]?.createdAt ?? null;
    const existing = byPhone.get(key);
    if (!existing) {
      byPhone.set(key, { totalSpentKop: c.totalSpentKop, lastOrderAt });
    } else {
      const maxSpent = c.totalSpentKop > existing.totalSpentKop ? c.totalSpentKop : existing.totalSpentKop;
      const latestOrder =
        lastOrderAt && (!existing.lastOrderAt || lastOrderAt > existing.lastOrderAt)
          ? lastOrderAt
          : existing.lastOrderAt;
      byPhone.set(key, { totalSpentKop: maxSpent, lastOrderAt: latestOrder });
    }
  }

  return links.map((l) => {
    const key = normalizePhoneDigits(l.phone);
    const cust = key ? byPhone.get(key) : undefined;
    const tier = computeLoyaltyTier(cust?.totalSpentKop ?? BigInt(0)).name;
    return {
      id: l.id,
      phone: l.phone,
      telegramChatId: l.telegramChatId,
      marketingOptOut: l.marketingOptOut,
      tier,
      lastOrderAt: cust?.lastOrderAt ?? null,
    };
  });
}

function filterSubscribers(
  subscribers: EnrichedSubscriber[],
  audienceType: AudienceType,
  audienceFilter: AudienceFilter | null | undefined,
): EnrichedSubscriber[] {
  const active = subscribers.filter((s) => !s.marketingOptOut);
  if (audienceType === "ALL") return active;

  if (audienceType === "TIER") {
    const targetTier: LoyaltyTierName = audienceFilter?.tier ?? "Старт";
    return active.filter((s) => s.tier === targetTier);
  }

  if (audienceType === "INACTIVE_DAYS") {
    const days = audienceFilter?.days ?? 14;
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
    return active.filter((s) => s.lastOrderAt === null || s.lastOrderAt.getTime() < cutoff);
  }

  return active;
}

export async function getAudienceCount(audienceType: AudienceType, audienceFilter: AudienceFilter | null | undefined) {
  const subscribers = await loadEnrichedSubscribers();
  const normalizedFilter = normalizeAudienceFilter(audienceType, audienceFilter);
  const matched = filterSubscribers(subscribers, audienceType, normalizedFilter);
  return {
    count: matched.length,
    samplePhonesMasked: matched.slice(0, 5).map((m) => maskPhone(m.phone, m.telegramChatId)),
  };
}

export async function getBroadcastsDashboard(ctx: AuthCtx) {
  const [subscribers, broadcasts, alertsConfig, myLink] = await Promise.all([
    loadEnrichedSubscribers(),
    db.telegramBroadcast.findMany({
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
    getOwnerAlertsConfig(),
    db.telegramLink.findUnique({ where: { userId: ctx.user.id }, select: { chatId: true } }),
  ]);

  const byTier: Record<LoyaltyTierName, number> = { Старт: 0, Свой: 0, Про: 0 };
  let activeForPromo = 0;
  let optedOut = 0;
  for (const s of subscribers) {
    if (s.marketingOptOut) {
      optedOut += 1;
    } else {
      activeForPromo += 1;
      byTier[s.tier] += 1;
    }
  }

  const defaultTestChatId = alertsConfig.chatId?.trim() || myLink?.chatId?.trim() || "";

  return {
    botUsername: getBroadcastBotUsername(),
    botConfigured: resolveBroadcastBotToken() !== null,
    defaultTestChatId,
    stats: {
      totalLinked: subscribers.length,
      activeForPromo,
      optedOut,
      byTier,
    },
    broadcasts: broadcasts.map((b) => ({
      id: b.id,
      title: b.title,
      body: b.body,
      imageUrl: b.imageUrl,
      buttonLabel: b.buttonLabel,
      buttonUrl: b.buttonUrl,
      audienceType: b.audienceType as AudienceType,
      audienceFilter: (b.audienceFilter ?? null) as AudienceFilter | null,
      status: b.status as "DRAFT" | "SENDING" | "SENT" | "FAILED",
      totalRecipients: b.totalRecipients,
      sentCount: b.sentCount,
      failedCount: b.failedCount,
      sentAt: b.sentAt ? b.sentAt.toISOString() : null,
      createdAt: b.createdAt.toISOString(),
      updatedAt: b.updatedAt.toISOString(),
    })),
  };
}

export async function createBroadcastDraft(input: BroadcastInput, ctx: AuthCtx) {
  const filter = normalizeAudienceFilter(input.audienceType, input.audienceFilter);
  const created = await db.telegramBroadcast.create({
    data: {
      title: input.title,
      body: input.body,
      imageUrl: input.imageUrl,
      buttonLabel: input.buttonLabel,
      buttonUrl: input.buttonUrl,
      audienceType: input.audienceType,
      audienceFilter: (filter ?? undefined) as Prisma.InputJsonValue | undefined,
      status: "DRAFT",
      createdById: ctx.user.id,
    },
  });
  return created;
}

export async function updateBroadcastDraft(id: string, input: BroadcastInput) {
  const existing = await db.telegramBroadcast.findUnique({ where: { id } });
  if (!existing) return { error: "Кампания не найдена", status: 404 as const };
  if (existing.status !== "DRAFT") {
    return { error: "Редактировать можно только черновик кампании", status: 409 as const };
  }
  const filter = normalizeAudienceFilter(input.audienceType, input.audienceFilter);
  const updated = await db.telegramBroadcast.update({
    where: { id },
    data: {
      title: input.title,
      body: input.body,
      imageUrl: input.imageUrl,
      buttonLabel: input.buttonLabel,
      buttonUrl: input.buttonUrl,
      audienceType: input.audienceType,
      audienceFilter: filter ? (filter as Prisma.InputJsonValue) : Prisma.DbNull,
    },
  });
  return { broadcast: updated };
}

export async function deleteBroadcastDraft(id: string) {
  const existing = await db.telegramBroadcast.findUnique({ where: { id } });
  if (!existing) return { error: "Кампания не найдена", status: 404 as const };
  if (existing.status !== "DRAFT") {
    return { error: "Удалить можно только черновик кампании", status: 409 as const };
  }
  await db.telegramBroadcast.delete({ where: { id } });
  return { ok: true as const };
}

async function sendTelegramBroadcastPayload(params: {
  token: string;
  chatId: string;
  body: string;
  imageUrl: string | null;
  buttonLabel: string | null;
  buttonUrl: string | null;
  isTest?: boolean;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const prefix = params.isTest ? "<i>🧪 Тестовая отправка рассылки ладно.</i>\n\n" : "";
  const footer = "\n\n<i>Отписаться от акций: /unsubscribe</i>";
  const htmlText = `${prefix}${escapeHtml(params.body)}${footer}`;

  const inlineKeyboard: Array<Array<{ text: string; url?: string; callback_data?: string }>> = [];
  if (params.buttonLabel && params.buttonUrl) {
    inlineKeyboard.push([{ text: params.buttonLabel, url: params.buttonUrl }]);
  }
  inlineKeyboard.push([{ text: "🔕 Отписаться от акций", callback_data: "unsub_promo" }]);
  const replyMarkup = { inline_keyboard: inlineKeyboard };

  const callApi = async (method: string, payload: Record<string, unknown>) => {
    const res = await fetch(`https://api.telegram.org/bot${params.token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000),
    });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string };
    if (!res.ok || !json.ok) {
      return { ok: false as const, error: json.description || `HTTP ${res.status}` };
    }
    return { ok: true as const };
  };

  try {
    if (params.imageUrl) {
      if (htmlText.length <= 1000) {
        return await callApi("sendPhoto", {
          chat_id: params.chatId,
          photo: params.imageUrl,
          caption: htmlText,
          parse_mode: "HTML",
          reply_markup: replyMarkup,
        });
      }
      const photoRes = await callApi("sendPhoto", {
        chat_id: params.chatId,
        photo: params.imageUrl,
      });
      if (!photoRes.ok) return photoRes;
      return await callApi("sendMessage", {
        chat_id: params.chatId,
        text: htmlText,
        parse_mode: "HTML",
        reply_markup: replyMarkup,
      });
    }

    return await callApi("sendMessage", {
      chat_id: params.chatId,
      text: htmlText,
      parse_mode: "HTML",
      reply_markup: replyMarkup,
    });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Сетевая ошибка Telegram" };
  }
}

export async function sendTestBroadcast(id: string, chatIdRaw: string | undefined, ctx: AuthCtx) {
  const broadcast = await db.telegramBroadcast.findUnique({ where: { id } });
  if (!broadcast) return { error: "Кампания не найдена", status: 404 as const };

  const token = resolveBroadcastBotToken();
  if (!token) {
    return { error: "Токен Telegram-бота не настроен на сервере (SITE_TG_BOT_TOKEN / LADNO_TG_BOT_TOKEN)", status: 400 as const };
  }

  let chatId = (chatIdRaw ?? "").trim().replace(/[^0-9-]/g, "");
  if (!chatId) {
    const cfg = await getOwnerAlertsConfig();
    chatId = cfg.chatId?.trim() || "";
  }
  if (!chatId) {
    const myLink = await db.telegramLink.findUnique({ where: { userId: ctx.user.id }, select: { chatId: true } });
    chatId = myLink?.chatId?.trim() || "";
  }
  if (!chatId) {
    return { error: "Укажите Telegram Chat ID для тестовой отправки", status: 400 as const };
  }

  const res = await sendTelegramBroadcastPayload({
    token,
    chatId,
    body: broadcast.body,
    imageUrl: broadcast.imageUrl,
    buttonLabel: broadcast.buttonLabel,
    buttonUrl: broadcast.buttonUrl,
    isTest: true,
  });

  if (!res.ok) {
    return { error: `Telegram вернул ошибку: ${res.error}`, status: 502 as const };
  }
  return { ok: true as const, chatId };
}

export async function sendBroadcastCampaign(id: string) {
  const broadcast = await db.telegramBroadcast.findUnique({ where: { id } });
  if (!broadcast) return { error: "Кампания не найдена", status: 404 as const };
  if (broadcast.status !== "DRAFT") {
    return { error: "Эту кампанию уже отправили или она сейчас отправляется", status: 409 as const };
  }

  const token = resolveBroadcastBotToken();
  if (!token) {
    return { error: "Токен Telegram-бота не настроен на сервере (SITE_TG_BOT_TOKEN / LADNO_TG_BOT_TOKEN)", status: 400 as const };
  }

  const subscribers = await loadEnrichedSubscribers();
  const recipients = filterSubscribers(
    subscribers,
    broadcast.audienceType as AudienceType,
    (broadcast.audienceFilter ?? null) as AudienceFilter | null,
  );

  if (recipients.length === 0) {
    return {
      ok: false as const,
      empty: true as const,
      message: "В выбранном сегменте нет доступных получателей (0 подписчиков). Кампания осталась в черновиках.",
    };
  }

  // Atomic transition DRAFT -> SENDING to prevent double sends
  const locked = await db.telegramBroadcast.updateMany({
    where: { id, status: "DRAFT" },
    data: {
      status: "SENDING",
      totalRecipients: recipients.length,
      sentCount: 0,
      failedCount: 0,
    },
  });
  if (locked.count === 0) {
    return { error: "Кампания уже запущена другим запросом", status: 409 as const };
  }

  let sentCount = 0;
  let failedCount = 0;

  for (let i = 0; i < recipients.length; i++) {
    const recipient = recipients[i];
    const res = await sendTelegramBroadcastPayload({
      token,
      chatId: recipient.telegramChatId,
      body: broadcast.body,
      imageUrl: broadcast.imageUrl,
      buttonLabel: broadcast.buttonLabel,
      buttonUrl: broadcast.buttonUrl,
      isTest: false,
    });

    if (res.ok) {
      sentCount += 1;
      await db.telegramBroadcastDelivery.create({
        data: {
          broadcastId: id,
          chatId: recipient.telegramChatId,
          phone: recipient.phone,
          status: "SENT",
        },
      });
    } else {
      failedCount += 1;
      await db.telegramBroadcastDelivery.create({
        data: {
          broadcastId: id,
          chatId: recipient.telegramChatId,
          phone: recipient.phone,
          status: "FAILED",
          error: res.error.slice(0, 500),
        },
      });
    }

    if (i < recipients.length - 1) {
      await new Promise((r) => setTimeout(r, 40));
    }
  }

  const finalStatus = sentCount > 0 ? "SENT" : "FAILED";
  const updated = await db.telegramBroadcast.update({
    where: { id },
    data: {
      status: finalStatus,
      totalRecipients: recipients.length,
      sentCount,
      failedCount,
      sentAt: new Date(),
    },
  });

  return {
    ok: true as const,
    status: finalStatus,
    totalRecipients: recipients.length,
    sentCount,
    failedCount,
    broadcast: updated,
  };
}
