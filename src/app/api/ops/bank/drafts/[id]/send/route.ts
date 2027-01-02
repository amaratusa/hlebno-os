export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/server/db";
import { requireApiAuth, toJsonSafe } from "@/server/ops/api-auth";
import { sberbankConfigured } from "@/server/integrations/sberbank";

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireApiAuth("finance.view");
  if ("res" in auth) return auth.res;
  const { id } = await params;
  const draft = await db.bankPaymentDraft.findFirst({
    where: { id, legalEntityId: { in: auth.ctx.legalEntityIds } },
  });
  if (!draft) return NextResponse.json({ error: "Черновик не найден" }, { status: 404 });
  const isLive = sberbankConfigured();
  const updated = await db.bankPaymentDraft.update({
    where: { id },
    data: {
      status: isLive ? "SENT" : "SENT_MOCK",
      externalId: `${isLive ? "SBER" : "MOCK"}-${Date.now().toString(36).toUpperCase()}`,
      sentAt: new Date(),
    },
  });
  return NextResponse.json(toJsonSafe(updated));
}
