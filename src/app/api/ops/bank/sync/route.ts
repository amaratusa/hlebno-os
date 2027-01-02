export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { requireApiAuth } from "@/server/ops/api-auth";
import { syncSberbankStatementOps } from "@/server/ops/bank";

export async function POST(req: NextRequest) {
  const auth = await requireApiAuth("finance.view");
  if ("res" in auth) return auth.res;
  const body = await req.json().catch(() => ({}));
  try {
    const result = await syncSberbankStatementOps(auth.ctx, typeof body.accountId === "string" ? body.accountId : undefined);
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Ошибка синхронизации" }, { status: 400 });
  }
}
