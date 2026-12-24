export const dynamic = "force-dynamic";
import { NextResponse } from "next/server";
import { requireApiAuth } from "@/server/ops/api-auth";
import { getComplianceDashboard } from "@/server/ops/compliance";

export async function GET() {
  const auth = await requireApiAuth();
  if ("res" in auth) return auth.res;
  const data = await getComplianceDashboard(auth.ctx);
  return NextResponse.json(data);
}
