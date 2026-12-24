export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/server/db";
import { addDays, parseDateOnly, todayMsk } from "@/lib/dates";
import { primaryLegalEntityId, requireApiAuth } from "@/server/ops/api-auth";

export async function POST(req: NextRequest) {
  const auth = await requireApiAuth();
  if ("res" in auth) return auth.res;
  const body = await req.json().catch(() => ({}));
  const action = String(body.action ?? "");
  const legalEntityId = primaryLegalEntityId(auth.ctx);

  if (action === "extinguish" && typeof body.id === "string") {
    const updated = await db.mercuryVsd.updateMany({
      where: { id: body.id, legalEntityId, status: "PENDING" },
      data: { status: "EXTINGUISHED", extinguishedAt: new Date(), extinguishedById: auth.ctx.user.id, extinguishedByName: auth.ctx.user.name },
    });
    return NextResponse.json({ updated: updated.count });
  }

  if (action === "reject" && typeof body.id === "string") {
    const updated = await db.mercuryVsd.updateMany({
      where: { id: body.id, legalEntityId, status: "PENDING" },
      data: { status: "REJECTED", extinguishedAt: new Date(), extinguishedById: auth.ctx.user.id, extinguishedByName: auth.ctx.user.name },
    });
    return NextResponse.json({ updated: updated.count });
  }

  if (action === "extinguish_all") {
    const updated = await db.mercuryVsd.updateMany({
      where: { legalEntityId, status: "PENDING" },
      data: { status: "EXTINGUISHED", extinguishedAt: new Date(), extinguishedById: auth.ctx.user.id, extinguishedByName: auth.ctx.user.name },
    });
    return NextResponse.json({ updated: updated.count });
  }

  if (action === "simulate") {
    const today = todayMsk();
    const samples = [
      { supplier: "ООО «ТЕСТ QA Молочка»", inn: "7709876543", product: "Масло сливочное 82,5% (монолит)", volume: "10 кг", days: 18 },
      { supplier: "Ферма «ЭкоМолоко»", inn: "5012445566", product: "Творог 9% для сырников", volume: "15 кг", days: 7 },
      { supplier: "Птицефабрика «Росинка»", inn: "5024112233", product: "Яйцо куриное С1", volume: "180 шт", days: 21 },
    ];
    const pick = samples[Math.floor(Math.random() * samples.length)];
    const code = `VSD-2026-${Math.floor(100000 + Math.random() * 900000)}`;
    const created = await db.mercuryVsd.create({
      data: {
        legalEntityId,
        uuid: code,
        supplierName: pick.supplier,
        supplierInn: pick.inn,
        productName: pick.product,
        volume: pick.volume,
        batchCode: `МОК-${today.slice(5).replace("-", "")}`,
        productionDate: parseDateOnly(today),
        expiryDate: parseDateOnly(addDays(today, pick.days)),
        status: "PENDING",
        isMock: true,
      },
    });
    return NextResponse.json(created, { status: 201 });
  }

  return NextResponse.json({ error: "Неизвестное действие" }, { status: 400 });
}
