export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { requireApiAuth } from "@/server/ops/api-auth";
import { sendTestBroadcast } from "@/server/ops/telegram-broadcasts";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireApiAuth("marketing.edit");
  if ("res" in auth) return auth.res;

  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as { chatId?: string };
  const result = await sendTestBroadcast(id, body?.chatId, auth.ctx);
  if ("error" in result) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return NextResponse.json(result);
}
