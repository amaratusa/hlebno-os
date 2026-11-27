import { db } from "../db";
import { audit } from "../audit";
import { assertPerm, type AuthCtx } from "../auth/context";
import { badRequest, notFound } from "../errors";
import { logSync, setState } from "./http";
import { getSetting } from "../services/settings";
import { tochkaBalances, tochkaCheck, tochkaConfigured, tochkaSyncStatement } from "./tochka";
import { iikoCheck, iikoConfigured, iikoSyncCatalog } from "./iiko";
import { aiCheck, aiConfigured, onecCheck, onecConfigured, sabyCheck, sabyConfigured, siteConfigured, telegramCheck, telegramConfigured, telegramSend } from "./others";

export interface IntegrationDef {
  key: string;
  title: string;
  description: string;
  env: string[];
  docs: string;
  configured: () => boolean;
  check?: () => Promise<{ ok: boolean; message: string; details?: unknown }>;
  capabilities: string[];
  notes?: string;
}

/** Реестр адаптеров. Статус «подключено» — только после успешной проверки реальным запросом. */
export const INTEGRATIONS: IntegrationDef[] = [
  {
    key: "tochka", title: "Точка Банк", description: "Счета, остатки и выписки по API банка; операции попадают в «Финансы» без дублей.",
    env: ["TOCHKA_API_TOKEN", "TOCHKA_API_BASE (необязательно)"], docs: "https://developers.tochka.com/docs/tochka-api/",
    configured: tochkaConfigured, check: tochkaCheck,
    capabilities: ["Проверка подключения и список счетов", "Остатки по счетам", "Загрузка выписки в выбранный счёт"],
    notes: "JWT-ключ выпускается в интернет-банке Точки с разрешениями ReadAccountsBasic, ReadBalances, ReadStatements. Платежи из системы не отправляются.",
  },
  {
    key: "iiko", title: "iiko", description: "Организации и номенклатура iiko Cloud; создание недостающих товаров в ассортименте.",
    env: ["IIKO_APP_ID", "IIKO_CLIENT_SECRET", "IIKO_API_KEY"], docs: "https://api.iiko.help/quickstart",
    configured: iikoConfigured, check: iikoCheck,
    capabilities: ["Проверка подключения и список организаций", "Загрузка номенклатуры в ассортимент"],
    notes: "Продажи и чеки (OLAP) — в iikoServer API, нужен отдельный доступ. До этого продажи загружаются импортом отчёта.",
  },
  {
    key: "saby", title: "Saby (СБИС)", description: "Проверка авторизации OAuth-приложения Saby. Обмен документами — после согласования методов.",
    env: ["SABY_CLIENT_ID", "SABY_APP_SECRET", "SABY_SECRET_KEY"], docs: "https://saby.ru/help/integration/api",
    configured: sabyConfigured, check: sabyCheck,
    capabilities: ["Проверка авторизации"],
    notes: "Продажи Saby Presto загружаются импортом отчёта, пока не согласованы методы API.",
  },
  {
    key: "onec", title: "1С", description: "Проверка OData-интерфейса опубликованной базы; обмен данными — выгрузками XLSX/CSV.",
    env: ["ONEC_BASE_URL", "ONEC_USER", "ONEC_PASSWORD"], docs: "https://its.1c.ru/db/v8std#content:-2145783155:hdoc",
    configured: onecConfigured, check: onecCheck,
    capabilities: ["Проверка доступа к OData", "Выгрузки операций, продаж и закупок для загрузки в 1С"],
    notes: "Регламентированный учёт остаётся в 1С (ТЗ §8).",
  },
  {
    key: "site", title: "Сайт ХЛЕБНО", description: "API каталога, цен, наличия и приёма заказов для интернет-магазина.",
    env: ["SITE_API_KEY"], docs: "/api/openapi",
    configured: siteConfigured,
    capabilities: ["GET /api/v1/public/catalog", "POST /api/v1/public/orders", "GET /api/v1/public/orders/{externalId}"],
    notes: "Сайт передаёт ключ в заголовке X-Api-Key. Проверить можно только наличие ключа: вызовы приходят со стороны сайта.",
  },
  {
    key: "telegram", title: "Telegram", description: "Уведомления: новые заказы с сайта, сводка дня, критические остатки, заявки на согласование.",
    env: ["TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID"], docs: "https://core.telegram.org/bots/api",
    configured: telegramConfigured, check: telegramCheck,
    capabilities: ["Проверка бота", "Тестовое сообщение", "Сводка дня по запросу", "Уведомление о заказах с сайта"],
  },
  {
    key: "ai", title: "AI-провайдер", description: "Модель, совместимая с OpenAI Chat Completions, для AI-ассистента.",
    env: ["AI_API_KEY", "AI_BASE_URL (необязательно)", "AI_MODEL (необязательно)"], docs: "https://platform.openai.com/docs/api-reference/chat",
    configured: aiConfigured, check: aiCheck,
    capabilities: ["Ответы на вопросы по агрегированным данным (только после разрешения в настройках AI)"],
    notes: "Передача данных внешнему AI выключена по умолчанию и включается собственником при наличии правового основания (ТЗ §15).",
  },
];

function def(key: string) {
  const d = INTEGRATIONS.find((i) => i.key === key);
  if (!d) throw notFound("Интеграция не найдена");
  return d;
}

export async function integrationsStatus(ctx: AuthCtx) {
  assertPerm(ctx, "integrations.manage");
  const states = new Map((await db.integrationState.findMany()).map((s) => [s.key, s]));
  return INTEGRATIONS.map((i) => {
    const s = states.get(i.key);
    const configured = i.configured();
    const status = !configured ? "NOT_CONFIGURED" : s?.lastStatus === "OK" ? "CONNECTED" : s?.lastStatus === "ERROR" ? "ERROR" : i.check ? "UNCHECKED" : "CONFIGURED";
    return {
      key: i.key, title: i.title, description: i.description, env: i.env, docs: i.docs, capabilities: i.capabilities, notes: i.notes ?? null,
      configured, status, canCheck: !!i.check, lastCheckAt: s?.lastCheckAt ?? null, lastError: s?.lastError ?? null, lastSyncAt: s?.lastSyncAt ?? null, settings: s?.settings ?? null,
    };
  });
}

export async function integrationLogs(ctx: AuthCtx, key?: string) {
  assertPerm(ctx, "integrations.manage");
  return db.integrationLog.findMany({ where: key ? { integration: key } : {}, orderBy: { createdAt: "desc" }, take: 100 });
}

export async function checkIntegration(ctx: AuthCtx, key: string) {
  assertPerm(ctx, "integrations.manage");
  const d = def(key);
  if (!d.configured()) throw badRequest(`Не заданы переменные окружения: ${d.env.join(", ")}`);
  if (!d.check) throw badRequest("Для этой интеграции проверка выполняется со стороны внешней системы");
  try {
    const r = await d.check();
    await setState(key, { lastStatus: "OK", lastError: null, lastCheckAt: new Date() });
    await logSync(key, "check", "OK", r.message);
    await audit(ctx, "integration.check", "integration", key, { summary: `${d.title}: ${r.message}` });
    return r;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await setState(key, { lastStatus: "ERROR", lastError: msg.slice(0, 500), lastCheckAt: new Date() });
    await logSync(key, "check", "ERROR", msg);
    throw badRequest(`${d.title}: ${msg}`);
  }
}

function requireConnected(key: string) {
  const d = def(key);
  if (!d.configured()) throw badRequest(`${d.title} не подключён: задайте ${d.env.join(", ")}`);
}

export async function runIntegrationAction(ctx: AuthCtx, key: string, action: string, body: Record<string, unknown>) {
  assertPerm(ctx, "integrations.manage");
  requireConnected(key);
  try {
    let result: unknown;
    if (key === "tochka" && action === "balances") result = await tochkaBalances();
    else if (key === "tochka" && action === "statement") {
      const { tochkaAccountId, accountId, from, to } = body as Record<string, string>;
      if (!tochkaAccountId || !accountId || !/^\d{4}-\d{2}-\d{2}$/.test(from ?? "") || !/^\d{4}-\d{2}-\d{2}$/.test(to ?? "")) throw badRequest("Укажите счёт Точки, счёт ХЛЕБНО OS и период");
      const acc = await db.account.findUnique({ where: { id: accountId } });
      if (!acc || !ctx.legalEntityIds.includes(acc.legalEntityId)) throw badRequest("Счёт недоступен");
      result = await tochkaSyncStatement({ tochkaAccountId, accountId, from, to, userId: ctx.user.id });
    } else if (key === "iiko" && action === "catalog") {
      const organizationId = String(body.organizationId ?? "");
      if (!organizationId) throw badRequest("Укажите организацию iiko");
      result = await iikoSyncCatalog(organizationId);
    } else if (key === "telegram" && action === "test") {
      await telegramSend("ХЛЕБНО OS: тестовое сообщение. Уведомления настроены.");
      result = { ok: true };
    } else if (key === "telegram" && action === "digest") {
      const { dailyDigest } = await import("../services/ops/digest");
      await telegramSend(await dailyDigest(ctx));
      result = { ok: true };
    } else throw badRequest("Неизвестное действие");
    await setState(key, { lastSyncAt: new Date(), lastStatus: "OK", lastError: null });
    await audit(ctx, "integration.action", "integration", key, { summary: `${def(key).title}: ${action}` });
    return result;
  } catch (e) {
    if (e instanceof Error && !(e as { status?: number }).status) {
      await logSync(key, action, "ERROR", e.message);
      throw badRequest(`${def(key).title}: ${e.message}`);
    }
    throw e;
  }
}

/** Уведомление в Telegram без влияния на основную операцию (ошибки только журналируются). */
export async function notify(text: string, dedupeKey?: string, topic?: "orders" | "approvals" | "messenger") {
  if (!telegramConfigured()) return;
  try {
    // Объявления из мессенджера уходят в Telegram только при явно включённом переключателе.
    if (topic === "messenger") {
      if ((await getSetting<boolean>("telegram.notifyMessenger")) !== true) return;
    } else if (topic) {
      const key = topic === "orders" ? "telegram.notifyOrders" : "telegram.notifyApprovals";
      if ((await getSetting<boolean>(key)) === false) return;
    }
    if (dedupeKey && (await db.integrationLog.findUnique({ where: { dedupeKey } }))) return;
    await telegramSend(text);
    await logSync("telegram", "notify", "OK", text.slice(0, 200), undefined, dedupeKey);
  } catch (e) {
    await logSync("telegram", "notify", "ERROR", e instanceof Error ? e.message : String(e));
  }
}
