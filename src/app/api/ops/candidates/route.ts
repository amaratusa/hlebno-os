export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { requireApiAuth, toJsonSafe } from "@/server/ops/api-auth";
import { getCandidatesDashboard } from "@/server/ops/candidates";

export async function GET(req: NextRequest) {
  const auth = await requireApiAuth("candidates.view");
  if ("res" in auth) return auth.res;
  const sp = req.nextUrl.searchParams;
  const data = await getCandidatesDashboard(auth.ctx, {
    status: sp.get("status") ?? undefined,
    vacancy: sp.get("vacancy") ?? undefined,
    source: sp.get("source") ?? undefined,
    q: sp.get("q") ?? undefined,
  });
  return NextResponse.json(toJsonSafe(data));
}
