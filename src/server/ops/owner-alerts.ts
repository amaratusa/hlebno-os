import "server-only";
import { db } from "@/server/db";
import type { AuthCtx } from "@/server/auth/context";
import { primaryLegalEntityId } from "./api-auth";

export type OwnerAlertEvent = "Z_REPORT" | "REFUND" | "LOW_STOCK" | "LOW_REVIEW" | "TEST";

export interface OwnerAlertsConfig {
  enabled: boolean;
  chatId: string;
  zReport: boolean;
  refunds: boolean;
  lowStock: boolean;
  lowReviews: boolean;
}

const ALERTS_CONFIG_KEY = "ops.owner_alerts.config";

export const DEFAULT_ALERTS_CONFIG: OwnerAlertsConfig = {
  enabled: true,
  chatId: "",
  zReport: true,
  refunds: true,
  lowStock: true,
  lowReviews: true,
};

function resolveBotToken(): string | null {
  const token = (process.env.LADNO_TG_BOT_TOKEN || process.env.TELEGRAM_APPROVALS_BOT_TOKEN || "").trim();
  if (!token || !/^\d{5,20}:[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  return token;
}

export function ownerAlertBotConfigured(): boolean {
  return resolveBotToken() !== null;
}

export async function getOwnerAlertsConfig(): Promise<OwnerAlertsConfig> {
  const row = await db.appSetting.findUnique({ where: { key: ALERTS_CONFIG_KEY } });
  const raw = (row?.value ?? {}) as Partial<OwnerAlertsConfig>;
  return { ...DEFAULT_ALERTS_CONFIG, ...raw };
}

export async function saveOwnerAlertsConfig(patch: Partial<OwnerAlertsConfig>): Promise<OwnerAlertsConfig> {
  const cur = await getOwnerAlertsConfig();
  const next: OwnerAlertsConfig = {
    enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : cur.enabled,
    chatId: patch.chatId !== undefined ? String(patch.chatId).trim().replace(/[^0-9-]/g, "").slice(0, 32) : cur.chatId,
    zReport: patch.zReport !== undefined ? Boolean(patch.zReport) : cur.zReport,
    refunds: patch.refunds !== undefined ? Boolean(patch.refunds) : cur.refunds,
    lowStock: patch.lowStock !== undefined ? Boolean(patch.lowStock) : cur.lowStock,
    lowReviews: patch.lowReviews !== undefined ? Boolean(patch.lowReviews) : cur.lowReviews,
  };
  await db.appSetting.upsert({
    where: { key: ALERTS_CONFIG_KEY },
    create: { key: ALERTS_CONFIG_KEY, value: next as never },
    update: { value: next as never },
  });
  return next;
}

async function resolveOwnerChatId(configChatId: string): Promise<string | null> {
  if (configChatId.trim()) return configChatId.trim();
  const link = await db.telegramLink.findFirst({
    where: { user: { role: "OWNER" } },
    select: { chatId: true },
  });
  return link?.chatId ?? null;
}

export async function getOwnerAlertsDashboard(ctx: AuthCtx) {
  const legalEntityId = primaryLegalEntityId(ctx);
  const [config, logs, myLink] = await Promise.all([
    getOwnerAlertsConfig(),
    db.ownerAlertLog.findMany({
      where: { legalEntityId },
      orderBy: { createdAt: "desc" },
      take: 30,
    }),
    db.telegramLink.findUnique({ where: { userId: ctx.user.id }, select: { chatId: true } }),
  ]);

  return {
    botConfigured: ownerAlertBotConfigured(),
    botUsername: process.env.LADNO_TG_BOT_USERNAME || process.env.TELEGRAM_APPROVALS_BOT_USERNAME || "ladno_agent",
    linkedChatId: myLink?.chatId ?? null,
    config,
    logs: logs.map((l) => ({
      id: l.id,
      eventType: l.eventType as OwnerAlertEvent,
      chatId: l.chatId,
      message: l.message,
      deliveryStatus: l.deliveryStatus as "SENT" | "PREVIEW" | "FAILED",
      errorText: l.errorText,
      createdAt: l.createdAt.toISOString(),
    })),
  };
}

export async function sendOwnerAlert(legalEntityId: string, eventType: OwnerAlertEvent, message: string, overrideChatId?: string) {
  const config = await getOwnerAlertsConfig();
  if (eventType !== "TEST") {
    if (!config.enabled) return { status: "SKIPPED" as const };
    if (eventType === "Z_REPORT" && !config.zReport) return { status: "SKIPPED" as const };
    if (eventType === "REFUND" && !config.refunds) return { status: "SKIPPED" as const };
    if (eventType === "LOW_STOCK" && !config.lowStock) return { status: "SKIPPED" as const };
    if (eventType === "LOW_REVIEW" && !config.lowReviews) return { status: "SKIPPED" as const };
  }

  const chatId = (overrideChatId?.trim() || (await resolveOwnerChatId(config.chatId))) ?? null;
  const token = resolveBotToken();

  let deliveryStatus: "SENT" | "PREVIEW" | "FAILED" = "PREVIEW";
  let errorText: string | null = null;

  if (token && chatId) {
    try {
      const resp = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(4000),
        body: JSON.stringify({
          chat_id: chatId,
          text: message,
          link_preview_options: { is_disabled: true },
        }),
      });
      const data = (await resp.json().catch(() => null)) as { ok?: boolean; description?: string } | null;
      if (resp.ok && data?.ok) {
        deliveryStatus = "SENT";
      } else {
        deliveryStatus = "FAILED";
        errorText = data?.description ? String(data.description).slice(0, 200) : `HTTP ${resp.status}`;
      }
    } catch {
      deliveryStatus = "FAILED";
      errorText = "Таймаут или сетевая ошибка Telegram API";
    }
  } else {
    deliveryStatus = "PREVIEW";
    errorText = !chatId ? "Не указан Telegram Chat ID владельца" : "Не задан токен бота (LADNO_TG_BOT_TOKEN)";
  }

  const log = await db.ownerAlertLog.create({
    data: { legalEntityId, eventType, chatId, message, deliveryStatus, errorText },
  });
  return { status: deliveryStatus, log, errorText };
}

export async function notifyOwnerZReport(p: {
  legalEntityId: string;
  shiftNumber: number;
  netKop: number;
  salesCount: number;
  diffKop: number | null;
  cashierName: string;
}) {
  try {
    const revRub = Math.round(p.netKop / 100).toLocaleString("ru-RU");
    const avgRub = p.salesCount > 0 ? Math.round(p.netKop / p.salesCount / 100).toLocaleString("ru-RU") : "0";
    const diffLine =
      p.diffKop === null
        ? "Пересчёт наличных: не указан"
        : p.diffKop === 0
          ? "Расхождение по кассе: 0 ₽ (ровно)"
          : `Расхождение по кассе: ${p.diffKop > 0 ? "+" : ""}${Math.round(p.diffKop / 100).toLocaleString("ru-RU")} ₽`;
    const msg = [
      `📊 Z-отчёт · Смена №${p.shiftNumber} закрыта`,
      `Выручка: ${revRub} ₽`,
      `Чеков: ${p.salesCount} · Средний чек: ${avgRub} ₽`,
      diffLine,
      `Закрыл(а): ${p.cashierName}`,
    ].join("\n");
    await sendOwnerAlert(p.legalEntityId, "Z_REPORT", msg);
  } catch {
    // Non-blocking
  }
}

export async function notifyOwnerRefund(p: {
  legalEntityId: string;
  kind: "REFUND" | "CANCEL";
  receiptNumber: string | number;
  amountKop: number;
  reason: string;
  cashierName: string;
}) {
  try {
    const rub = Math.round(p.amountKop / 100).toLocaleString("ru-RU");
    const title = p.kind === "REFUND" ? "↩️ Возврат по чеку" : "🚫 Аннулирование чека";
    const msg = [
      `${title} №${p.receiptNumber}`,
      `Сумма: ${rub} ₽`,
      `Причина: ${p.reason || "не указана"}`,
      `Кассир: ${p.cashierName}`,
    ].join("\n");
    await sendOwnerAlert(p.legalEntityId, "REFUND", msg);
  } catch {
    // Non-blocking
  }
}

export async function notifyOwnerLowReview(p: {
  legalEntityId: string;
  orderNumber: number;
  score: number;
  comment: string | null;
}) {
  try {
    if (p.score > 3) return;
    const msg = [
      `⚠️ Низкий отзыв (${p.score}★) по заказу №${p.orderNumber}`,
      p.comment ? `Комментарий: «${p.comment.slice(0, 240)}»` : "Без текстового комментария",
    ].join("\n");
    await sendOwnerAlert(p.legalEntityId, "LOW_REVIEW", msg);
  } catch {
    // Non-blocking
  }
}
