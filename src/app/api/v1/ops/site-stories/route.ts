import { NextResponse, type NextRequest } from "next/server";
import { requireApiAuth } from "@/server/ops/api-auth";
import { createOpsSiteStory, listOpsSiteStories } from "@/server/services/site-p2";
import { AppError } from "@/server/errors";
import { z } from "zod";

export async function GET() {
  const auth = await requireApiAuth("marketing.view");
  if ("res" in auth) return auth.res;
  return NextResponse.json({ stories: await listOpsSiteStories() });
}

export async function POST(req: NextRequest) {
  const auth = await requireApiAuth("marketing.edit");
  if ("res" in auth) return auth.res;
  try {
    const body = await req.json().catch(() => ({}));
    const created = await createOpsSiteStory(body);
    return NextResponse.json({ story: created }, { status: 201 });
  } catch (err) {
    if (err instanceof AppError) return NextResponse.json({ error: err.message }, { status: err.status });
    if (err instanceof z.ZodError) return NextResponse.json({ error: err.issues[0]?.message ?? "Ошибка валидации" }, { status: 400 });
    return NextResponse.json({ error: "Не удалось создать историю" }, { status: 500 });
  }
}
