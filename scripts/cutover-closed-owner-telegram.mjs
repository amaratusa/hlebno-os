const oldWebhook = "https://hlebno-telegram-ingress.vercel.app/api/telegram/webhook";
const newWebhook = "https://hlebno-owner-telegram.vercel.app/api/telegram/webhook";
const origin = "https://hlebno-owner-check.vercel.app";
const env = process.env;
const token = env.TELEGRAM_APPROVALS_BOT_TOKEN?.trim();
const secret = env.TELEGRAM_APPROVALS_WEBHOOK_SECRET;
function stop(step) {
  console.error("Hlebno Telegram cutover stopped: " + step);
  process.exit(1);
}
if (env.VERCEL_ENV !== "production" || env.HLEBNO_OWNER_RELEASE !== "1" || env.DEMO_MODE !== "0" ||
    env.HLEBNO_TELEGRAM_ENABLED !== "1" || env.TELEGRAM_APPROVALS_BOT_USERNAME !== "XlebnoOSbot" ||
    env.TELEGRAM_APPROVALS_OS_ORIGIN !== origin || !/^\d{5,20}:[A-Za-z0-9_-]{20,100}$/.test(token ?? "") ||
    !/^[A-Za-z0-9_-]{32,128}$/.test(secret ?? "")) stop("unexpected project, feature or secret setup");
async function tg(method, payload = {}) {
  let response;
  try {
    response = await fetch("https://api.telegram.org/bot" + token + "/" + method, {
    method: "POST", headers: {"content-type":"application/json"},
    redirect: "error", signal: AbortSignal.timeout(16000), body: JSON.stringify(payload),
  });
  } catch (e) {
    const tag = e?.name === "TimeoutError" ? "timeout" : "network";
    stop(method + " failed: " + tag);
  }
  let data;
  try { data = await response.json(); }
  catch { stop(method + " did not return JSON (HTTP " + response.status + ")"); }
  if (!response.ok || data.ok !== true) {
    const code = Number.isInteger(data.error_code) ? data.error_code : 0;
    stop(method + " rejected by Telegram (HTTP " + response.status + ", API " + code + ")");
  }
  return data.result;
}
let stage = "verifying the closed cabinet and protected Telegram route";
try {
  const os = await fetch(origin + "/login", {redirect:"manual",signal:AbortSignal.timeout(8000)});
  const location = os.headers.get("location") ?? "";
  if (os.status !== 302 || !location.startsWith("https://vercel.com/sso-api")) stop("the cabinet did not request Vercel sign-in");
  const ping = (key) => fetch(newWebhook, {
    method:"POST", redirect:"manual",signal:AbortSignal.timeout(8000),body:"{}",
    headers:{"content-type":"application/json", ...(key ? {"x-telegram-bot-api-secret-token":key} : {})},
  });
  if ((await ping()).status !== 401 || (await ping("A".repeat(65))).status !== 401 ||
      (await ping(secret)).status !== 204) stop("gateway did not pass unsigned, wrong-secret and signed checks");
  const nonWebhook = await fetch(new URL("/login",newWebhook), {redirect:"manual",signal:AbortSignal.timeout(8000)});
  if (nonWebhook.status !== 404) stop("gateway exposes a second route");
  console.log("Hlebno Telegram: closed login and separate relay checks passed (302/401/401/204/404).");
  stage = "verifying bot identity and current route";
  const me = await tg("getMe");
  if (me.username?.toLowerCase() !== "xlebnoosbot") stop("token does not belong to the selected bot");
  const before = await tg("getWebhookInfo");
  if (before.url === newWebhook) {
    console.log("Hlebno Telegram: bot already points to the verified owner relay.");
  } else {
    if (before.url !== oldWebhook) stop("the bot has an unexpected current relay");
    if (before.pending_update_count !== 0) stop("wait for pending test requests to clear before switching");
    stage = "setting webhook from known test relay to verified owner relay";
    await tg("setWebhook", {url:newWebhook, secret_token:secret, allowed_updates:["message"], max_connections:5, drop_pending_updates:true});
    stage = "confirming final Telegram webhook";
    if ((await tg("getWebhookInfo")).url !== newWebhook) stop("could not confirm the final route");
    console.log("Hlebno Telegram: @XlebnoOSbot routed to the verified closed owner cabinet.");
  }
} catch {
  stop(stage);
}
