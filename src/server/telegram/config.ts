import { timingSafeEqual } from "node:crypto";

export function telegramConfig(env = process.env) {
  const { HLEBNO_TELEGRAM_ENABLED, TELEGRAM_APPROVALS_BOT_TOKEN: rawToken, TELEGRAM_APPROVALS_BOT_USERNAME: username, TELEGRAM_APPROVALS_WEBHOOK_SECRET: secret, TELEGRAM_APPROVALS_OS_ORIGIN: raw } = env;
  const token = rawToken?.trim();
  if (HLEBNO_TELEGRAM_ENABLED !== "1" || env.DEMO_MODE === "1" || !raw ||
      !token || !/^\d{5,20}:[A-Za-z0-9_-]{20,100}$/.test(token) ||
      !username || !/^[a-z][a-z0-9_]{2,28}bot$/i.test(username) ||
      !secret || !/^[A-Za-z0-9_-]{32,128}$/.test(secret)) return null;
  try {
    const url = new URL(raw);
    if ((url.protocol !== "https:" && !(env.NODE_ENV !== "production" && url.protocol === "http:" && url.hostname === "127.0.0.1")) ||
        url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    return { token, username, secret, origin: url.origin };
  } catch {
    return null;
  }
}

export type TelegramConfig = NonNullable<ReturnType<typeof telegramConfig>>;
export const PAIR_CODE = /^[A-Za-z0-9_-]{24}$/;
export function validWebhookSecret(expected: string, candidate: string | null) {
  if (!candidate || candidate.length !== expected.length) return false;
  const input = Buffer.from(candidate);
  const known = Buffer.from(expected);
  return input.length === known.length && timingSafeEqual(known, input);
}

export function osButtonUrl(c: TelegramConfig, path: string) {
  const url = new URL("/login", c.origin);
  url.searchParams.set("next", path);
  return url.href;
}
