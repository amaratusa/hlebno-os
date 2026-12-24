export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { requireApiAuth, toJsonSafe } from "@/server/ops/api-auth";
import { getBankDashboard, saveSberbankConfig } from "@/server/ops/bank";

export async function GET(req: NextRequest) {
  const auth = await requireApiAuth("finance.view");
  if ("res" in auth) return auth.res;
  const sp = req.nextUrl.searchParams;
  const data = await getBankDashboard(auth.ctx, {
    from: sp.get("from") ?? undefined,
    to: sp.get("to") ?? undefined,
    kind: sp.get("kind") ?? undefined,
    q: sp.get("q") ?? undefined,
    accountId: sp.get("accountId") ?? undefined,
  });
  return NextResponse.json(toJsonSafe(data));
}

export async function PATCH(req: NextRequest) {
  const auth = await requireApiAuth("finance.view");
  if ("res" in auth) return auth.res;
  const body = await req.json().catch(() => ({}));
  const saved = await saveSberbankConfig(body, auth.ctx.user.id);
  return NextResponse.json({ config: saved });
}
