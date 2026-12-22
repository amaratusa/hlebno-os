export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { requireApiAuth } from "@/server/ops/api-auth";
import {
  broadcastInputSchema,
  createBroadcastDraft,
  getBroadcastsDashboard,
} from "@/server/ops/telegram-broadcasts";

export async function GET() {
  const auth = await requireApiAuth("marketing.view");
  if ("res" in auth) return auth.res;
  const data = await getBroadcastsDashboard(auth.ctx);
  return NextResponse.json(data);
}

export async function POST(req: NextRequest) {
  const auth = await requireApiAuth("marketing.edit");
  if ("res" in auth) return auth.res;

  const body = await req.json().catch(() => null);
  const parsed = broadcastInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Проверьте заполнение полей" },
      { status: 400 },
    );
  }

  const broadcast = await createBroadcastDraft(parsed.data, auth.ctx);
  return NextResponse.json({ ok: true, broadcast }, { status: 201 });
}
