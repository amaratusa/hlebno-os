export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/server/db";
import { primaryLegalEntityId, requireApiAuth } from "@/server/ops/api-auth";
import { parseDataMatrixCode } from "@/server/ops/compliance";

export async function POST(req: NextRequest) {
  const auth = await requireApiAuth();
  if ("res" in auth) return auth.res;
  const body = await req.json().catch(() => ({}));
  const action = String(body.action ?? "");
  const legalEntityId = primaryLegalEntityId(auth.ctx);

  if (action === "receive") {
    const parsed = parseDataMatrixCode(String(body.rawCode ?? ""));
    if (!parsed.valid) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const productName = String(body.productName ?? "").trim() || `Маркированный товар (GTIN ${parsed.gtin})`;
    const category = ["DAIRY", "WATER", "DRINKS", "OTHER"].includes(body.category) ? body.category : "DAIRY";
    try {
      const created = await db.chestnyZnakCode.create({
        data: {
          legalEntityId,
          gtin: parsed.gtin,
          serial: parsed.serial,
          rawCode: parsed.rawCode,
          productName: productName.slice(0, 160),
          category,
          status: "IN_STOCK",
          isMock: !process.env.CRPT_API_TOKEN,
        },
      });
      return NextResponse.json(created, { status: 201 });
    } catch (e) {
      if ((e as { code?: string }).code === "P2002") {
        return NextResponse.json({ error: "Этот код DataMatrix уже числится в реестре" }, { status: 409 });
      }
      throw e;
    }
  }

  if (action === "retire") {
    const status = body.reason === "WRITTEN_OFF" ? "WRITTEN_OFF" : "SOLD";
    const reasonText = status === "WRITTEN_OFF" ? "Списание (брак / истёк срок)" : String(body.reasonText ?? "Выбытие (продажа / использование)");
    if (typeof body.id === "string") {
      const updated = await db.chestnyZnakCode.updateMany({
        where: { id: body.id, legalEntityId, status: "IN_STOCK" },
        data: { status, soldAt: status === "SOLD" ? new Date() : null, retiredAt: new Date(), retiredReason: reasonText, retiredById: auth.ctx.user.id },
      });
      return NextResponse.json({ updated: updated.count });
    }
    if (typeof body.rawCode === "string" && body.rawCode.trim()) {
      const parsed = parseDataMatrixCode(body.rawCode);
      if (!parsed.valid) return NextResponse.json({ error: parsed.error }, { status: 400 });
      const existing = await db.chestnyZnakCode.findUnique({ where: { rawCode: parsed.rawCode } });
      if (existing) {
        await db.chestnyZnakCode.update({
          where: { id: existing.id },
          data: { status: "SOLD", soldAt: new Date(), retiredAt: new Date(), retiredReason: reasonText, retiredById: auth.ctx.user.id },
        });
        return NextResponse.json({ updated: 1, code: existing.rawCode });
      }
      // If scanned directly at POS for a code not previously received, register and immediately retire
      await db.chestnyZnakCode.create({
        data: {
          legalEntityId,
          gtin: parsed.gtin,
          serial: parsed.serial,
          rawCode: parsed.rawCode,
          productName: String(body.productName ?? "Товар с кассы (DataMatrix)").slice(0, 160),
          category: "DAIRY",
          status: "SOLD",
          soldAt: new Date(),
          retiredAt: new Date(),
          retiredReason: reasonText,
          retiredById: auth.ctx.user.id,
          isMock: !process.env.CRPT_API_TOKEN,
        },
      });
      return NextResponse.json({ updated: 1, code: parsed.rawCode });
    }
  }

  return NextResponse.json({ error: "Неизвестное действие" }, { status: 400 });
}
