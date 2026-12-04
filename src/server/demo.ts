import { forbidden } from "./errors";
import type { AuthCtx } from "./auth/context";
import { hasPersistentStorage } from "./services/media-storage";

/**
 * Режим публичного демо-стенда (DEMO_MODE=1). Локально и в рабочей установке выключен.
 * - файлы не сохраняются, пока нет постоянного хранилища (Vercel Blob);
 * - мгновенная доставка (SSE) выключена, мессенджер обновляется опросом;
 * - гостевым учёткам (DEMO_GUEST_EMAIL и фиксированные демо-логины) запрещены действия, которые помешают другим.
 */
export const isDemo = () => process.env.DEMO_MODE === "1";

/** Эмулятор подключается отдельно и только на явно тестовом окружении. */
export const deliveryEmulatorEnabled = () => isDemo() && process.env.DELIVERY_EMULATOR_ENABLED === "1";

/** Дополнительные демо-логины, которые нельзя использовать, чтобы сломать стенд (пароль/2FA/настройки). */
const DEMO_SHARED_LOGINS = ["seller@hlebno.local"];

export const DEMO_UPLOAD_MESSAGE = "В демо-версии загрузка файлов отключена";

export function assertUploadsAllowed() {
  // В демо запрещаем запись на эфемерный диск. Если подключено постоянное
  // хранилище (BLOB_READ_WRITE_TOKEN), загрузка разрешена и владельцу стенда.
  if (isDemo() && !hasPersistentStorage()) throw forbidden(DEMO_UPLOAD_MESSAGE);
}

export function isDemoGuest(email: string | undefined | null) {
  if (!isDemo() || !email) return false;
  const e = email.trim().toLowerCase();
  const guest = process.env.DEMO_GUEST_EMAIL?.trim().toLowerCase();
  return (!!guest && e === guest) || DEMO_SHARED_LOGINS.includes(e);
}

/** Маршруты, закрытые для гостя: учётные записи, пароль и 2FA, настройки и интеграции. */
const GUEST_BLOCKED: [string, RegExp][] = [
  ["POST", /^\/auth\/(password|2fa\/(setup|enable|disable|backup-codes))$/],
  ["DELETE", /^\/auth\/sessions\//],
  ["PATCH", /^\/me\/preferences$/],
  ["POST", /^\/users(\/|$)/],
  ["PATCH", /^\/users\//],
  ["PATCH", /^\/settings\//],
  ["POST", /^\/integrations\//],
  // POST /ai/ask и /ai/summary/refresh доступны гостю-собственнику (дневной лимит в самом ассистенте).
  ["POST", /^\/pos\/pin$/],
  ["PATCH", /^\/pos\/settings$/],
  ["PATCH", /^\/pos\/payment-settings$/],
  // Гость может сделать кассой свой браузер и выключить этот режим, но не трогает чужие кассы.
  ["PATCH", /^\/pos\/terminals\//],
  ["DELETE", /^\/pos\/terminals\//],
];

export function assertGuestAllowed(ctx: AuthCtx | null, method: string, path: string) {
  if (!ctx || !isDemoGuest(ctx.user.email)) return;
  if (GUEST_BLOCKED.some(([m, re]) => m === method && re.test(path))) {
    throw forbidden("В демо-версии это действие недоступно для гостевого входа");
  }
}

/** Подсказка на странице входа: показывается, только если заданы обе переменные. */
export function demoLoginHint() {
  const email = process.env.DEMO_GUEST_EMAIL, password = process.env.DEMO_GUEST_PASSWORD;
  return isDemo() && email && password ? { email, password } : null;
}
