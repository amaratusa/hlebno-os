import { NextResponse } from "next/server";
import { requireApiAuth } from "@/server/ops/api-auth";
import { listOpsSiteSubscriptions } from "@/server/services/site-p2";

export async function GET() {
  const auth = await requireApiAuth("marketing.view");
  if ("res" in auth) return auth.res;
  return NextResponse.json({ subscriptions: await listOpsSiteSubscriptions() });
}
