import { describe, expect, it } from "vitest";
import { privateCommand } from "@/server/telegram/update";
import { telegramConfig, validWebhookSecret } from "@/server/telegram/config";
import { loginDestination } from "@/lib/login-destination";

describe("Telegram: границы доверия", () => {
  it("не переадресует на произвольные страницы или домены", () => {
    for (const target of ["/purchasing", "/purchasing/aB123_01", "/settings"]) expect(loginDestination(target)).toBe(target);
    for (const url of ["https://example.test", "//example.test", "/purchasing/../settings", "/purchasing/%2F", "/settings?x=1", ["/settings"], "/purchasing/a\n"]) {
      expect(loginDestination(url)).toBe("/");
    }
  });

  it("принимает только свежие команды из личного диалога", () => {
    const now = 1_800_000_000_000;
    const from = { id: 123, is_bot: false };
    const chat = { id: 123, type: "private" };
    const m = { date: now / 1000, text: "/pending@test_bot", chat, from };
    const parse = (patch: Partial<typeof m>) => privateCommand({ update_id: 1, message: { ...m, ...patch } }, "test_bot", now);
    expect(parse({})).toEqual({ id: 1, chatId: "123", command: "pending" });
    for (const patch of [{ date: m.date - 301 }, { chat: { ...chat, id: 456 } }, { chat: { ...chat, type: "group" } }, { from: { ...from, is_bot: true } }, { text: "/approve" }, { text: "/link@otherbot" }]) expect(parse(patch)).toBeNull();
    expect(privateCommand({ update_id: 1, message: { ...m, forward_origin: { type: "user" } } }, "test_bot", now)).toBeNull();
  });

  it("отключает интеграцию в демо и при неверной конфигурации", () => {
    const env = {
      NODE_ENV: "production" as const, HLEBNO_TELEGRAM_ENABLED: "1", TELEGRAM_APPROVALS_BOT_TOKEN: "123456:abc1234567890123456789",
      TELEGRAM_APPROVALS_BOT_USERNAME: "XlebnoTestBot", TELEGRAM_APPROVALS_WEBHOOK_SECRET: "synthetic_secret_test_only_123456", TELEGRAM_APPROVALS_OS_ORIGIN: "https://os.example.test",
    };
    expect(telegramConfig(env)?.origin).toBe("https://os.example.test");
    expect(telegramConfig({ ...env, TELEGRAM_APPROVALS_BOT_TOKEN: ` ${env.TELEGRAM_APPROVALS_BOT_TOKEN}\n` })?.token).toBe(env.TELEGRAM_APPROVALS_BOT_TOKEN);
    expect(telegramConfig({ ...env, DEMO_MODE: "1" })).toBeNull();
    expect(telegramConfig({ ...env, TELEGRAM_APPROVALS_OS_ORIGIN: "http://os.example.test" })).toBeNull();
    expect(telegramConfig({ ...env, TELEGRAM_APPROVALS_OS_ORIGIN: "https://os.example.test/path" })).toBeNull();
    expect(telegramConfig({ ...env, TELEGRAM_APPROVALS_OS_ORIGIN: "https://user:pass@os.example.test" })).toBeNull();
    expect(validWebhookSecret(env.TELEGRAM_APPROVALS_WEBHOOK_SECRET, env.TELEGRAM_APPROVALS_WEBHOOK_SECRET)).toBe(true);
    expect(validWebhookSecret("abcdef", "abcdeé")).toBe(false);
  });
});
