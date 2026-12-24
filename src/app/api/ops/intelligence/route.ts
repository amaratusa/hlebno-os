export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { requireApiAuth } from "@/server/ops/api-auth";
import { getIntelligenceOverview } from "@/server/ops/intelligence";

const ALLOWED = ["analytics.view", "production.view", "ai.use"] as const;

export async function GET(req: NextRequest) {
  const auth = await requireApiAuth();
  if ("res" in auth) return auth.res;
  if (!ALLOWED.some((p) => auth.ctx.permissions.has(p))) {
    return NextResponse.json({ error: "Недостаточно прав" }, { status: 403 });
  }
  const sp = req.nextUrl.searchParams;
  const data = await getIntelligenceOverview(auth.ctx, {
    date: sp.get("date") ?? undefined,
    bufferPct: sp.get("bufferPct") ? Number(sp.get("bufferPct")) : undefined,
  });
  return NextResponse.json(data);
}
