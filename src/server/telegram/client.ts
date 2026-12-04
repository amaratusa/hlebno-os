import type { TelegramConfig } from "./config";

export type BotButton = { text: string; url: string };
export type SendResult = "sent" | "rejected" | "uncertain";

export async function sendBotMessage(config: TelegramConfig, chatId: string, message: string, buttons: BotButton[] = []): Promise<SendResult> {
  try {
    const result = await fetch(`https://api.telegram.org/bot${config.token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(3500),
      body: JSON.stringify({
        chat_id: chatId, text: message, link_preview_options: { is_disabled: true },
        ...(buttons.length ? { reply_markup: { inline_keyboard: buttons.map((b) => [b]) } } : {}),
      }),
    });
    const data: unknown = await result.json();
    if (typeof data === "object" && data !== null && "ok" in data) {
      if (result.ok && data.ok === true) return "sent";
      if (result.status < 500 && data.ok === false) return "rejected";
    }
  } catch { /* No URL or Telegram error in logs: it may contain the bot token. */ }
  return "uncertain";
}
