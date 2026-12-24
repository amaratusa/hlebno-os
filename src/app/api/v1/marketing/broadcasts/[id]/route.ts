export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { requireApiAuth } from "@/server/ops/api-auth";
import {
  broadcastInputSchema,
  deleteBroadcastDraft,
  updateBroadcastDraft,
} from "@/server/ops/telegram-broadcasts";

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireApiAuth("marketing.edit");
  if ("res" in auth) return auth.res;

  const { id } = await params;
  const body = await req.json().catch(() => null);
  const parsed = broadcastInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Проверьте заполнение полей" },
      { status: 400 },
    );
  }

  const result = await updateBroadcastDraft(id, parsed.data);
  if ("error" in result) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return NextResponse.json({ ok: true, broadcast: result.broadcast });
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireApiAuth("marketing.edit");
  if ("res" in auth) return auth.res;

  const { id } = await params;
  const result = await deleteBroadcastDraft(id);
  if ("error" in result) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return NextResponse.json({ ok: true });
}
