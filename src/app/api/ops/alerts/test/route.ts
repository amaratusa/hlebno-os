export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { primaryLegalEntityId, requireApiAuth } from "@/server/ops/api-auth";
import { sendOwnerAlert } from "@/server/ops/owner-alerts";

export async function POST(req: NextRequest) {
  const auth = await requireApiAuth();
  if ("res" in auth) return auth.res;
  const body = await req.json().catch(() => ({}));
  const chatId = typeof body.chatId === "string" ? body.chatId : undefined;
  const nowMsk = new Date().toLocaleString("ru-RU", { timeZone: "Europe/Moscow" });
  const msg = [
    "🔔 Тестовый алерт владельцу · ладно. OS",
    `Время: ${nowMsk} (MSK)`,
    "Подключены события: Z-отчёты, возвраты/отмены чеков, критические остатки и отзывы ≤ 3★.",
    `Инициатор: ${auth.ctx.user.name}`,
  ].join("\n");
  const result = await sendOwnerAlert(primaryLegalEntityId(auth.ctx), "TEST", msg, chatId);
  return NextResponse.json(result);
}
