import { describe, expect, it } from "vitest";
import { isAiQuotaError, redactSecrets } from "@/server/integrations/others";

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
  });
});
