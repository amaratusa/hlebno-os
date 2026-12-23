import { NextResponse, type NextRequest } from "next/server";
import {
  handleSupportTelegramWebhook,
  verifySiteSupportTelegramWebhookSecret,
} from "@/server/site/support-bot";

export async function POST(req: NextRequest) {
  const secret = req.headers.get("x-telegram-bot-api-secret-token");
  if (!verifySiteSupportTelegramWebhookSecret(secret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const body = await req.json().catch(() => ({}));
    await handleSupportTelegramWebhook(body);
  } catch (err) {
    console.error("[site-support-tg-webhook]", err);
  }
  return NextResponse.json({ ok: true }, { status: 200 });
}
