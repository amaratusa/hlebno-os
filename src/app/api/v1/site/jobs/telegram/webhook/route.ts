import { NextResponse, type NextRequest } from "next/server";
import {
  handleJobsTelegramWebhook,
  verifyJobsTelegramWebhookSecret,
} from "@/server/site/jobs-bot";

export async function POST(req: NextRequest) {
  const secret = req.headers.get("x-telegram-bot-api-secret-token");
  if (!verifyJobsTelegramWebhookSecret(secret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const body = await req.json().catch(() => ({}));
    await handleJobsTelegramWebhook(body);
  } catch (err) {
    console.error("[site-jobs-tg-webhook]", err);
  }
  return NextResponse.json({ ok: true }, { status: 200 });
}
