export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/server/db";
import { primaryLegalEntityId, requireApiAuth } from "@/server/ops/api-auth";

export async function POST(req: NextRequest) {
  const auth = await requireApiAuth("production.view");
  if ("res" in auth) return auth.res;
  const body = await req.json().catch(() => ({}));
  const name = String(body.name ?? "").trim();
  const minTempC = Number(body.minTempC);
  const maxTempC = Number(body.maxTempC);
  const kind = ["FRIDGE", "FREEZER", "SHOWCASE", "PROOFER", "OTHER"].includes(body.kind) ? body.kind : "FRIDGE";
  if (!name || !Number.isFinite(minTempC) || !Number.isFinite(maxTempC) || minTempC >= maxTempC) {
    return NextResponse.json({ error: "Укажите название и корректный диапазон min < max °C" }, { status: 400 });
  }
  const created = await db.haccpEquipment.create({
    data: { legalEntityId: primaryLegalEntityId(auth.ctx), name: name.slice(0, 120), kind, minTempC, maxTempC },
  });
  return NextResponse.json(created, { status: 201 });
}
