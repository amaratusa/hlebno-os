export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { requireApiAuth } from "@/server/ops/api-auth";
import { getHaccpDashboard } from "@/server/ops/haccp";

export async function GET(req: NextRequest) {
  const auth = await requireApiAuth("production.view");
  if ("res" in auth) return auth.res;
  const sp = req.nextUrl.searchParams;
  const data = await getHaccpDashboard(auth.ctx, {
    from: sp.get("from") ?? undefined,
    to: sp.get("to") ?? undefined,
  });
  return NextResponse.json(data);
}
