import { afterEach, expect, it, vi } from "vitest";

const script = new URL("../../scripts/setup-telegram-approvals.mjs", import.meta.url).href;
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("настраивает только указанный бот и загружает JPG и меню", async () => {
  const endpoint = "https://isolated.example.test/api/telegram/webhook";
  vi.stubEnv("TELEGRAM_APPROVALS_WEBHOOK_URL", endpoint);
  vi.stubEnv("TELEGRAM_APPROVALS_BOT_TOKEN", "123456:synthetic-bot-token-test-only");
  vi.stubEnv("TELEGRAM_APPROVALS_WEBHOOK_SECRET", "synthetic-webhook-secret-test-only");
  vi.stubEnv("TELEGRAM_APPROVALS_BOT_USERNAME", "FixtureHlebnoBot");
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  const calls = new Map<string, RequestInit>();
  let configured = false;
  vi.stubGlobal("fetch", vi.fn(async (url: string | URL, opts: RequestInit) => {
    if (String(url) === endpoint) {
      expect(new Headers(opts.headers).get("x-telegram-bot-api-secret-token")).toBe("synthetic-webhook-secret-test-only");
      return new Response(null, { status: 204 });
    }
    const method = new URL(url).pathname.split("/").at(-1)!;
    calls.set(method, opts);
    if (method === "getMe") return Response.json({ ok: true, result: { username: "FixtureHlebnoBot" } });
    if (method === "getWebhookInfo") return Response.json({ ok: true, result: { url: configured ? endpoint : "" } });
    if (method === "setWebhook") configured = true;
    return Response.json({ ok: true, result: true });
  }));
  await import(script);
  expect(configured).toBe(true);
  expect(JSON.parse(calls.get("setMyName")!.body as string)).toEqual({ name: "ХЛЕБНО ОС" });
  expect(JSON.parse(calls.get("setMyCommands")!.body as string).commands.map((command: { command: string }) => command.command)).toContain("done");
  const form = calls.get("setMyProfilePhoto")!.body as FormData;
  expect(form.get("photo")).toBe('{"type":"static","photo":"attach://avatar"}');
  const jpg = form.get("avatar") as Blob;
  expect(jpg.type).toBe("image/jpeg");
  expect([...new Uint8Array(await jpg.arrayBuffer()).slice(0, 3)]).toEqual([255, 216, 255]);
});
