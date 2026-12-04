/** Run only from a trusted terminal; inject secrets via environment, not argv. */
const token = process.env.TELEGRAM_APPROVALS_BOT_TOKEN;
const username = process.env.TELEGRAM_APPROVALS_BOT_USERNAME;
const secret = process.env.TELEGRAM_APPROVALS_WEBHOOK_SECRET;
const webhook = process.env.TELEGRAM_APPROVALS_WEBHOOK_URL;
if (!token || !/^\d{5,20}:[A-Za-z0-9_-]{20,100}$/.test(token) || !username ||
    !/^[a-z][a-z0-9_]{2,28}bot$/i.test(username) || !secret || !/^[A-Za-z0-9_-]{32,128}$/.test(secret) || !webhook) {
  console.error("Задайте TELEGRAM_APPROVALS_BOT_TOKEN, TELEGRAM_APPROVALS_BOT_USERNAME, TELEGRAM_APPROVALS_WEBHOOK_SECRET и TELEGRAM_APPROVALS_WEBHOOK_URL.");
  process.exit(1);
}
async function tg(method, body) {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(8000), headers: { "content-type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  const result = await response.json();
  if (!response.ok || result.ok !== true) throw new Error(`Telegram отклонил ${method}`);
  return result.result;
}
try {
  const endpoint = new URL(webhook);
  if (endpoint.protocol !== "https:" || endpoint.pathname !== "/api/telegram/webhook" ||
      endpoint.username || endpoint.password || endpoint.search || endpoint.hash) throw new Error("endpoint");
  const me = await tg("getMe");
  if (me.username?.toLowerCase() !== username.toLowerCase()) throw new Error("wrong bot");
  // Никакого снятия уже установленного webhook у другого сервиса.
  const before = await tg("getWebhookInfo");
  if (before.url && before.url !== endpoint.href) throw new Error("already in use");
  // Проверка маршрутизации и секрета безопасным пустым обновлением (не создаёт сообщения).
  const res = await fetch(endpoint, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(8000),
    headers: { "Content-Type": "application/json", "X-Telegram-Bot-Api-Secret-Token": secret }, body: "{}",
  });
  if (res.status !== 204) throw new Error("unreachable");
  await tg("setWebhook", { url: endpoint.href, secret_token: secret, allowed_updates: ["message"], max_connections: 5 });
  await tg("setMyCommands", { commands: [
    { command: "start", description: "Что умеет бот" },
    { command: "link", description: "Код для подключения профиля" },
    { command: "pending", description: "Заявки на согласование" },
    { command: "status", description: "Проверить привязку" },
    { command: "unlink", description: "Отключить уведомления" },
  ] });
  if ((await tg("getWebhookInfo")).url !== endpoint.href) throw new Error("verification");
  console.log(`@${me.username}: endpoint проверен, webhook и меню команд настроены.`);
} catch {
  // Любая диагностическая ошибка может включать URL с токеном; наружу отдаём только фиксированный текст.
  console.error("Подключение не подтверждено. Проверьте владельца бота, наличие старого webhook, доступность HTTPS-маршрута и совпадение секретов.");
  process.exitCode = 1;
}
