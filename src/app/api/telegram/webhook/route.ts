import { telegramConfig, validWebhookSecret } from "@/server/telegram/config";
import { privateCommand } from "@/server/telegram/update";
import { handlePrivateCommand } from "@/server/telegram/service";
import { hitShared } from "@/server/rate-limit";

export const runtime = "nodejs";
const MAX_BYTES = 16_384;
const reply = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(req: Request) {
  const config = telegramConfig();
  if (!config) return reply(404);
  if (!validWebhookSecret(config.secret, req.headers.get("x-telegram-bot-api-secret-token"))) return reply(401);
  if (Number(req.headers.get("content-length")) > MAX_BYTES) return reply(413);
  const reader = req.body?.getReader();
  if (!reader) return reply(400);
  const bytes = new Uint8Array(MAX_BYTES);
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.length > MAX_BYTES) { void reader.cancel().catch(() => undefined); return reply(413); }
      bytes.set(value, length);
      length += value.length;
    }
  } catch {
    return reply(400);
  } finally {
    reader.releaseLock();
  }
  let update: unknown;
  try { update = JSON.parse(new TextDecoder().decode(bytes.subarray(0, length))); } catch { return reply(400); }
  const action = privateCommand(update, config.username);
  if (!action) return reply(204);
  try {
    if (await hitShared(`telegram:chat:${action.chatId}`, { limit: 12, windowMs: 60_000 })) return reply(204);
    if (await hitShared(`telegram:update:${config.username}:${action.id}`, { limit: 1, windowMs: 11 * 60_000 })) return reply(204);
    await handlePrivateCommand(config, action.chatId, action.command);
    return reply(204);
  } catch {
    // Don't log incoming chat IDs, pair codes or outbound errors containing bot details.
    return reply(503);
  }
}
