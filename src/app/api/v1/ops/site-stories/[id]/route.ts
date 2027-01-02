import { NextResponse, type NextRequest } from "next/server";
import { requireApiAuth } from "@/server/ops/api-auth";
import { deleteOpsSiteStory, updateOpsSiteStory } from "@/server/services/site-p2";
import { AppError } from "@/server/errors";
import { z } from "zod";

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireApiAuth("marketing.edit");
  if ("res" in auth) return auth.res;
  try {
    const { id } = await ctx.params;
    const body = await req.json().catch(() => ({}));
    const updated = await updateOpsSiteStory(id, body);
    return NextResponse.json({ story: updated });
  } catch (err) {
    if (err instanceof AppError) return NextResponse.json({ error: err.message }, { status: err.status });
    if (err instanceof z.ZodError) return NextResponse.json({ error: err.issues[0]?.message ?? "Ошибка валидации" }, { status: 400 });
    return NextResponse.json({ error: "Не удалось обновить историю" }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireApiAuth("marketing.edit");
  if ("res" in auth) return auth.res;
  try {
    const { id } = await ctx.params;
    return NextResponse.json(await deleteOpsSiteStory(id));
  } catch (err) {
    if (err instanceof AppError) return NextResponse.json({ error: err.message }, { status: err.status });
    return NextResponse.json({ error: "Не удалось удалить историю" }, { status: 500 });
  }
}
