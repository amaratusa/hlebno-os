export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { requireApiAuth, toJsonSafe } from "@/server/ops/api-auth";
import { getSupportDashboard } from "@/server/ops/support";

export async function GET(req: NextRequest) {
  const auth = await requireApiAuth();
  if ("res" in auth) return auth.res;
  const perms = auth.ctx.permissions;
  if (!perms.has("orders.view") && !perms.has("customers.view")) {
    return NextResponse.json({ error: "Недостаточно прав" }, { status: 403 });
  }
  const sp = req.nextUrl.searchParams;
  const data = await getSupportDashboard(auth.ctx, {
    status: sp.get("status") ?? undefined,
    q: sp.get("q") ?? undefined,
  });
  return NextResponse.json(toJsonSafe(data));
}
