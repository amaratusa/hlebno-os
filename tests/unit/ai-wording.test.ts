import { describe, expect, it } from "vitest";
import { isAiQuotaError, parseAiUsage, redactSecrets } from "@/server/integrations/others";

describe("формулировки коуча: безопасность и квота", () => {
  it("не оставляет ключи в тексте ошибки", () => {
    expect(redactSecrets("Authorization: Bearer sk-abcDEFGHIJKLMNOPQRSTUV")).toMatch(/Bearer \*\*\*/);
    expect(redactSecrets("AI_API_KEY=sk-abcdefghijklmnopqrstuv")).not.toMatch(/sk-/);
    expect(redactSecrets("plain error")).toBe("plain error");
  });
  it("узнаёт отказ по квоте и 429 — такие ошибки нельзя повторять", () => {
    expect(isAiQuotaError("Квота AI-провайдера исчерпана")).toBe(true);
    expect(isAiQuotaError("HTTP 429: {\"error\":{\"code\":\"insufficient_quota\"}}")).toBe(true);
    expect(isAiQuotaError("HTTP 500: server error")).toBe(false);
    expect(isAiQuotaError("HTTP 429: credit_balance_exhausted")).toBe(true);
  });
  it("разбирает расход токенов из ответа модели", () => {
    expect(parseAiUsage({ usage: { prompt_tokens: 120, completion_tokens: 40, total_tokens: 160 } }, "gpt-6-luna")).toEqual({
      promptTokens: 120, completionTokens: 40, totalTokens: 160, model: "gpt-6-luna",
    });
    expect(parseAiUsage({ choices: [] }, "gpt-6-luna")).toBeNull();
  });
});
