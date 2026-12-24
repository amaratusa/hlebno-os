export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/server/db";
import { requireApiAuth } from "@/server/ops/api-auth";

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireApiAuth("finance.view");
  if ("res" in auth) return auth.res;
  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  const categoryId = typeof body.categoryId === "string" && body.categoryId ? body.categoryId : null;
  const tx = await db.transaction.findFirst({
    where: { id, legalEntityId: { in: auth.ctx.legalEntityIds } },
  });
  if (!tx) return NextResponse.json({ error: "Операция не найдена" }, { status: 404 });
  await db.transaction.update({ where: { id }, data: { categoryId } });
  return NextResponse.json({ ok: true });
}
