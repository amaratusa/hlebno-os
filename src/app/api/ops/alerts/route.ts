export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { requireApiAuth } from "@/server/ops/api-auth";
import { getOwnerAlertsDashboard, saveOwnerAlertsConfig } from "@/server/ops/owner-alerts";

export async function GET() {
  const auth = await requireApiAuth();
  if ("res" in auth) return auth.res;
  const data = await getOwnerAlertsDashboard(auth.ctx);
  return NextResponse.json(data);
}

export async function PATCH(req: NextRequest) {
  const auth = await requireApiAuth();
  if ("res" in auth) return auth.res;
  const body = await req.json().catch(() => ({}));
  const config = await saveOwnerAlertsConfig(body);
  return NextResponse.json({ config });
}
