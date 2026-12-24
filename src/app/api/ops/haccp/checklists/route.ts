export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/server/db";
import { parseDateOnly, todayMsk } from "@/lib/dates";
import { primaryLegalEntityId, requireApiAuth } from "@/server/ops/api-auth";

export async function POST(req: NextRequest) {
  const auth = await requireApiAuth("production.view");
  if ("res" in auth) return auth.res;
  const body = await req.json().catch(() => ({}));
  const templateId = String(body.templateId ?? "");
  const dateStr = typeof body.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : todayMsk();
  const items = Array.isArray(body.items) ? body.items : [];

  const tpl = await db.haccpChecklistTemplate.findFirst({
    where: { id: templateId, legalEntityId: { in: auth.ctx.legalEntityIds } },
  });
  if (!tpl) return NextResponse.json({ error: "Шаблон чек-листа не найден" }, { status: 404 });

  const sanitized = items.map((it: Record<string, unknown>, idx: number) => ({
    id: String(it.id ?? `item-${idx}`),
    text: String(it.text ?? "").slice(0, 240),
    done: Boolean(it.done),
    photoUrl: typeof it.photoUrl === "string" && it.photoUrl.length <= 200_000 ? it.photoUrl : null,
  }));
  const completedCount = sanitized.filter((i: { done: boolean }) => i.done).length;
  const totalCount = sanitized.length;

  const created = await db.haccpChecklistRun.create({
    data: {
      legalEntityId: primaryLegalEntityId(auth.ctx),
      templateId: tpl.id,
      date: parseDateOnly(dateStr),
      kind: tpl.kind,
      title: tpl.title,
      items: sanitized as never,
      completedCount,
      totalCount,
      completedAt: new Date(),
      completedById: auth.ctx.user.id,
      completedByName: auth.ctx.user.name,
    },
  });
  return NextResponse.json(created, { status: 201 });
}
