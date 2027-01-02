import { afterEach, describe, expect, it, vi } from "vitest";
import { createDispatcher, defineRoute } from "@/server/api/router";
import { aiCheck } from "@/server/integrations/others";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("системные настройки: параметры маршрута", () => {
  const handler = async ({ params }: { params: Record<string, string> }) => params;
  const dispatch = createDispatcher([
    defineRoute({ method: "PATCH", path: "/settings/:key", summary: "test", tag: "test", auth: false, handler }),
    defineRoute({ method: "PATCH", path: "/orders/:id", summary: "test", tag: "test", auth: false, handler }),
  ]);
  const call = (path: string) => dispatch(new Request("https://example.test/api/v1" + path, {
    method: "PATCH", headers: { "Content-Type": "application/json", Origin: "https://example.test" }, body: JSON.stringify({ value: true }),
  }));

  it("принимает ключи настроек с точкой", async () => {
    for (const key of ["ai.allowExternal", "onboarding.dismissed", "company.displayName", "telegram.notifyOrders"]) {
      const r = await call("/settings/" + key);
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual({ key });
    }
  });

  it("не расширяет остальные маршруты и отклоняет посторонние символы", async () => {
    expect((await call("/orders/abc-123")).status).toBe(200);
    for (const path of ["/orders/abc.def", "/settings/a..b", "/settings/a.b.c", "/settings/a.b%2Fc", "/settings/a%2F..%2Fb", "/settings/" + "a".repeat(60) + ".bbbb"]) {
      expect((await call(path)).status).toBe(404);
    }
  });
});

describe("проверка AI-провайдера", () => {
  it("отправляет один короткий запрос в chat/completions", async () => {
    vi.stubEnv("AI_API_KEY", "test-key");
    vi.stubEnv("AI_BASE_URL", "https://ai.example.test/v1");
    vi.stubEnv("AI_MODEL_ANALYTICS", "gpt-6.2-sol");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: "OK" } }] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(aiCheck()).resolves.toMatchObject({ ok: true, details: { model: "gpt-6.2-sol" } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://ai.example.test/v1/chat/completions");
    expect(init.method).toBe("POST");
    const body = JSON.parse(String(init.body));
    expect(body.model).toBe("gpt-6.2-sol");
    expect(body.max_completion_tokens).toBe(200);
    expect(body.messages).toEqual([{ role: "user", content: "Ответь одним словом: OK" }]);
  });

  it("не повторяет запрос при ошибке и отклоняет пустой ответ", async () => {
    vi.stubEnv("AI_API_KEY", "test-key");
    vi.stubEnv("AI_BASE_URL", "https://ai.example.test/v1");
    const fail = vi.fn(async () => new Response("unavailable", { status: 503 }));
    vi.stubGlobal("fetch", fail);
    await expect(aiCheck()).rejects.toThrow("HTTP 503");
    expect(fail).toHaveBeenCalledTimes(1);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: "" } }] }), { status: 200 })));
    await expect(aiCheck()).rejects.toThrow("пустой ответ");
  });
});
