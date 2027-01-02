export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/server/db";
import { primaryLegalEntityId, requireApiAuth, toJsonSafe } from "@/server/ops/api-auth";

export async function POST(req: NextRequest) {
  const auth = await requireApiAuth("finance.view");
  if ("res" in auth) return auth.res;
  const body = await req.json().catch(() => ({}));
  const recipientName = String(body.recipientName ?? "").trim();
  const purpose = String(body.purpose ?? "").trim();
  const amountRub = Number(body.amountRub);
  if (!recipientName || !purpose || !Number.isFinite(amountRub) || amountRub <= 0) {
    return NextResponse.json({ error: "Укажите получателя, сумму и назначение платежа" }, { status: 400 });
  }
  const draft = await db.bankPaymentDraft.create({
    data: {
      legalEntityId: primaryLegalEntityId(auth.ctx),
      accountId: typeof body.accountId === "string" && body.accountId ? body.accountId : null,
      supplierId: typeof body.supplierId === "string" && body.supplierId ? body.supplierId : null,
      recipientName: recipientName.slice(0, 160),
      recipientInn: typeof body.recipientInn === "string" ? body.recipientInn.trim().slice(0, 12) : null,
      recipientKpp: typeof body.recipientKpp === "string" ? body.recipientKpp.trim().slice(0, 9) : null,
      recipientAccount: typeof body.recipientAccount === "string" ? body.recipientAccount.replace(/[^0-9]/g, "").slice(0, 20) : null,
      recipientBik: typeof body.recipientBik === "string" ? body.recipientBik.replace(/[^0-9]/g, "").slice(0, 9) : null,
      recipientBank: typeof body.recipientBank === "string" ? body.recipientBank.trim().slice(0, 120) : null,
      amountKop: BigInt(Math.round(amountRub * 100)),
      purpose: purpose.slice(0, 500),
      status: "DRAFT",
      createdById: auth.ctx.user.id,
    },
  });
  return NextResponse.json(toJsonSafe(draft), { status: 201 });
}
