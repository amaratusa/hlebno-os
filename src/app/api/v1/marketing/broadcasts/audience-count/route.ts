export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { requireApiAuth } from "@/server/ops/api-auth";
import { audienceInputSchema, getAudienceCount } from "@/server/ops/telegram-broadcasts";

export async function POST(req: NextRequest) {
  const auth = await requireApiAuth("marketing.view");
  if ("res" in auth) return auth.res;

  const body = await req.json().catch(() => ({}));
  const parsed = audienceInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Некорректные параметры сегмента" },
      { status: 400 },
    );
  }

  const result = await getAudienceCount(parsed.data.audienceType, parsed.data.audienceFilter);
  return NextResponse.json(result);
}
