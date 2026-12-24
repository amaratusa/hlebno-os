export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/server/db";
import { parseDateOnly, todayMsk } from "@/lib/dates";
import { primaryLegalEntityId, requireApiAuth } from "@/server/ops/api-auth";

export async function POST(req: NextRequest) {
  const auth = await requireApiAuth("production.view");
  if ("res" in auth) return auth.res;
  const body = await req.json().catch(() => ({}));
  const equipmentId = String(body.equipmentId ?? "");
  const tempC = Number(body.tempC);
  const period = body.period === "EVENING" ? "EVENING" : "MORNING";
  const dateStr = typeof body.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : todayMsk();

  if (!equipmentId || !Number.isFinite(tempC)) {
    return NextResponse.json({ error: "Выберите оборудование и укажите температуру" }, { status: 400 });
  }
  const eq = await db.haccpEquipment.findFirst({
    where: { id: equipmentId, legalEntityId: { in: auth.ctx.legalEntityIds } },
  });
  if (!eq) return NextResponse.json({ error: "Оборудование не найдено" }, { status: 404 });

  const isAlert = tempC < eq.minTempC || tempC > eq.maxTempC;
  const created = await db.haccpTempLog.create({
    data: {
      legalEntityId: primaryLegalEntityId(auth.ctx),
      equipmentId: eq.id,
      date: parseDateOnly(dateStr),
      period,
      tempC,
      isAlert,
      comment: typeof body.comment === "string" && body.comment.trim() ? body.comment.trim().slice(0, 300) : null,
      recordedById: auth.ctx.user.id,
      recordedByName: auth.ctx.user.name,
    },
  });
  return NextResponse.json({ ...created, isAlert }, { status: 201 });
}
