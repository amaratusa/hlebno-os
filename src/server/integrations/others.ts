import { json, request } from "./http";

/** Saby (СБИС): проверка доступа по OAuth-приложению (app_client_id, app_secret, secret_key). */
export const sabyConfigured = () => !!(process.env.SABY_CLIENT_ID && process.env.SABY_APP_SECRET && process.env.SABY_SECRET_KEY);
export async function sabyCheck() {
  const r = await json<{ access_token?: string; sid?: string }>(
    await request("https://online.sbis.ru/oauth/service/", {
      method: "POST", headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ app_client_id: process.env.SABY_CLIENT_ID, app_secret: process.env.SABY_APP_SECRET, secret_key: process.env.SABY_SECRET_KEY }),
    }),
  );
  if (!r.access_token && !r.sid) throw new Error("Saby не выдал токен доступа");
  return { ok: true, message: "Авторизация в Saby успешна", details: {} };
}

/** 1С: стандартный интерфейс OData опубликованной базы (ONEC_BASE_URL …/odata/standard.odata). */
export const onecConfigured = () => !!(process.env.ONEC_BASE_URL && process.env.ONEC_USER);
export async function onecCheck() {
  const url = `${process.env.ONEC_BASE_URL!.replace(/\/$/, "")}/$metadata`;
  const auth = Buffer.from(`${process.env.ONEC_USER}:${process.env.ONEC_PASSWORD ?? ""}`).toString("base64");
  const res = await request(url, { headers: { Authorization: `Basic ${auth}` } });
  if (!res.ok) throw new Error(`1С ответила HTTP ${res.status}`);
  return { ok: true, message: "OData-интерфейс 1С доступен", details: {} };
}

/** Telegram Bot API: уведомления в чат (TELEGRAM_CHAT_ID). */
export const telegramConfigured = () => !!(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID);
const tg = (method: string) => `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/${method}`;
export async function telegramCheck() {
  const r = await json<{ ok: boolean; result?: { username?: string } }>(await request(tg("getMe")));
  if (!r.ok) throw new Error("Telegram отклонил токен");
  return { ok: true, message: `Бот @${r.result?.username ?? "?"} доступен`, details: {} };
}
export async function telegramSend(text: string) {
  const r = await json<{ ok: boolean; description?: string }>(
    await request(tg("sendMessage"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: process.env.TELEGRAM_CHAT_ID, text, disable_web_page_preview: true }) }),
  );
  if (!r.ok) throw new Error(r.description ?? "Сообщение не отправлено");
}

/** Сайт ХЛЕБНО: входящий ключ для каталога и заказов. Проверить можно только наличие ключа. */
export const siteConfigured = () => !!process.env.SITE_API_KEY && process.env.SITE_API_KEY.length >= 24;

/** AI-провайдер, совместимый с OpenAI Chat Completions. */
export const aiConfigured = () => !!process.env.AI_API_KEY;
export async function aiCheck() {
  const base = (process.env.AI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, "");
  const res = await request(`${base}/models`, { headers: { Authorization: `Bearer ${process.env.AI_API_KEY}` } });
  if (!res.ok) throw new Error(`AI-провайдер ответил HTTP ${res.status}`);
  return { ok: true, message: "AI-провайдер доступен", details: {} };
}
export async function aiChat(messages: { role: "system" | "user"; content: string }[]) {
  const base = (process.env.AI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, "");
  const r = await json<{ choices?: { message?: { content?: string } }[] }>(
    await request(`${base}/chat/completions`, {
      method: "POST", timeoutMs: 60_000,
      headers: { Authorization: `Bearer ${process.env.AI_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: process.env.AI_MODEL ?? "gpt-4o-mini", messages, temperature: 0.2 }),
    }, 2),
  );
  return r.choices?.[0]?.message?.content ?? "";
}
