import { NextResponse, type NextRequest } from "next/server";
import { handleSiteTelegramWebhook, verifySiteTelegramWebhookSecret } from "@/server/site/telegram-auth";

export async function POST(req: NextRequest) {
  const secret = req.headers.get("x-telegram-bot-api-secret-token");
  if (!verifySiteTelegramWebhookSecret(secret)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  try {
    const body = await req.json().catch(() => ({}));
    await handleSiteTelegramWebhook(body);
  } catch (err) {
    console.error("[site-tg-webhook]", err);
  }
  return NextResponse.json({ ok: true }, { status: 200 });
}
