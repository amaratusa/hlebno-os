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

/** Сайт ладно.: входящий ключ для каталога и заказов. Проверить можно только наличие ключа. */
export const siteConfigured = () => !!process.env.SITE_API_KEY && process.env.SITE_API_KEY.length >= 24;

/** AI-провайдер, совместимый с OpenAI Chat Completions. */
export const aiConfigured = () => !!process.env.AI_API_KEY;
export async function aiCheck() {
  // Тот же запрос и та же модель, что в AI-чате: ограниченный ключ может не иметь доступа к /models.
  const model = analyticsModelName();
  const chat = await aiChat(
    [{ role: "user", content: "Ответь одним словом: OK" }],
    { timeoutMs: 15_000, attempts: 1, maxTokens: 200, model },
  );
  await recordAiUsage("integration-check", chat.usage);
  if (!chat.text.trim()) throw new Error("AI-провайдер вернул пустой ответ");
  return { ok: true, message: "AI-провайдер доступен", details: { model } };
}
/** Убирает ключи и токены из текста ошибки, чтобы они не попали в журнал. */
export function redactSecrets(text: string): string {
  return text
    .replace(/Bearer\s+\S+/gi, "Bearer ***")
    .replace(/\b(sk|rk|key)-[a-zA-Z0-9_-]{8,}\b/g, "***")
    .replace(/AI_API_KEY\s*[=:]\s*\S+/gi, "AI_API_KEY=***");
}

/** Ошибка квоты или лимита (429 / insufficient_quota) — без повторных попыток, только шаблон. */
export function isAiQuotaError(message: string): boolean {
  return /insufficient_quota|credit_balance_exhausted|\bquota\b|HTTP 429\b|Квота AI-провайдера/i.test(message);
}

function isGeminiEndpoint(base: string, model: string) {
  return /generativelanguage\.googleapis\.com/i.test(base) || /gemini/i.test(model);
}

export interface AiUsage { promptTokens: number; completionTokens: number; totalTokens: number; model: string }

/** Разбор usage из ответа OpenAI-совместимого Chat Completions. */
export function parseAiUsage(payload: unknown, model: string): AiUsage | null {
  if (!payload || typeof payload !== "object") return null;
  const u = (payload as { usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } }).usage;
  if (!u || typeof u !== "object") return null;
  const promptTokens = Math.max(0, Number(u.prompt_tokens) || 0);
  const completionTokens = Math.max(0, Number(u.completion_tokens) || 0);
  const totalTokens = Math.max(0, Number(u.total_tokens) || promptTokens + completionTokens);
  if (!promptTokens && !completionTokens && !totalTokens) return null;
  return { promptTokens, completionTokens, totalTokens, model };
}

export type AiUsageTotals = { calls: number; promptTokens: number; completionTokens: number; totalTokens: number }

function emptyUsage(): AiUsageTotals { return { calls: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0 }; }

function addUsage(acc: AiUsageTotals, row: { promptTokens?: unknown; completionTokens?: unknown; totalTokens?: unknown }) {
  const p = Math.max(0, Number(row.promptTokens) || 0);
  const c = Math.max(0, Number(row.completionTokens) || 0);
  const t = Math.max(0, Number(row.totalTokens) || p + c);
  if (!p && !c && !t) return;
  acc.calls += 1;
  acc.promptTokens += p;
  acc.completionTokens += c;
  acc.totalTokens += t;
}

/** Записать расход токенов одного вызова (без секретов и текста запроса). */
export async function recordAiUsage(source: string, usage: AiUsage | null) {
  if (!usage) return;
  const { db } = await import("../db");
  await db.integrationLog.create({
    data: { integration: "ai", action: "usage", status: "OK", details: { source, promptTokens: usage.promptTokens, completionTokens: usage.completionTokens, totalTokens: usage.totalTokens, model: usage.model } as never },
  }).catch(() => undefined);
}

/** Сводка расхода токенов за сегодня (МСК) и за 7 дней — для экрана настроек. */
export async function summarizeAiUsage(): Promise<{ today: AiUsageTotals; week: AiUsageTotals; model: string | null; analyticsModel: string | null }> {
  const { db } = await import("../db");
  const { addDays, todayMsk } = await import("@/lib/dates");
  const today = todayMsk();
  const fromWeek = new Date(`${addDays(today, -6)}T00:00:00+03:00`);
  const fromToday = new Date(`${today}T00:00:00+03:00`);
  const rows = await db.integrationLog.findMany({
    where: { integration: "ai", action: "usage", createdAt: { gte: fromWeek } },
    select: { details: true, createdAt: true },
  });
  const week = emptyUsage();
  const day = emptyUsage();
  for (const r of rows) {
    const d = (r.details ?? {}) as { promptTokens?: number; completionTokens?: number; totalTokens?: number };
    addUsage(week, d);
    if (r.createdAt >= fromToday) addUsage(day, d);
  }
  return { today: day, week, model: process.env.AI_MODEL ?? null, analyticsModel: process.env.AI_MODEL_ANALYTICS ?? null };
}

export function coachModelName() { return process.env.AI_MODEL ?? "gpt-6-luna"; }
export function analyticsModelName() { return process.env.AI_MODEL_ANALYTICS ?? "gpt-6.2-sol"; }

function usesMaxCompletionTokens(model: string) {
  return /gpt-6/i.test(model);
}

function defaultReasoningEffort(base: string, model: string): "none" | "low" | undefined {
  if (isGeminiEndpoint(base, model)) return "low";
  // gpt-6.2-sol не принимает "none" (только low/medium/high/xhigh). Luna принимает "none".
  if (/gpt-6\.2/i.test(model)) return "low";
  if (/gpt-6/i.test(model)) return "none";
  return undefined;
}

/** Запрос к OpenAI-совместимому Chat Completions (AI_API_KEY, AI_BASE_URL; коуч — AI_MODEL=gpt-6-luna, аналитика — AI_MODEL_ANALYTICS=gpt-6.2-sol). */
export async function aiChat(messages: { role: "system" | "user"; content: string }[], opts?: { timeoutMs?: number; attempts?: number; maxTokens?: number; reasoningEffort?: "none" | "low" | "medium" | "high"; model?: string }): Promise<{ text: string; usage: AiUsage | null }> {
  if (!process.env.AI_API_KEY) throw new Error("AI-провайдер не настроен");
  const base = (process.env.AI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, "");
  const model = opts?.model ?? coachModelName();
  const body: Record<string, unknown> = { model, messages };
  // gpt-6.2-sol принимает только temperature по умолчанию (1); 0.2 даёт 400.
  if (!/gpt-6\.2/i.test(model)) body.temperature = 0.2;
  const maxTok = opts?.maxTokens ?? 1500;
  // GPT-6 (Luna, Sol) не принимают max_tokens — только max_completion_tokens.
  if (usesMaxCompletionTokens(model)) body.max_completion_tokens = maxTok;
  else body.max_tokens = maxTok;
  const effort = opts?.reasoningEffort ?? defaultReasoningEffort(base, model);
  if (effort) body.reasoning_effort = effort;
  try {
    const res = await request(`${base}/chat/completions`, {
      method: "POST", timeoutMs: opts?.timeoutMs ?? 15_000, retryOn429: false,
      headers: { Authorization: `Bearer ${process.env.AI_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }, opts?.attempts ?? 2);
    const raw = await res.text();
    if (!res.ok) {
      const msg = res.status === 429 || /insufficient_quota|credit_balance_exhausted/i.test(raw) ? "Квота AI-провайдера исчерпана" : redactSecrets(`HTTP ${res.status}: ${raw.slice(0, 200)}`);
      throw new Error(msg);
    }
    const r = JSON.parse(raw) as { choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } };
    return { text: r.choices?.[0]?.message?.content ?? "", usage: parseAiUsage(r, model) };
  } catch (e) {
    throw new Error(redactSecrets(e instanceof Error ? e.message : "нет ответа модели"));
  }
}
