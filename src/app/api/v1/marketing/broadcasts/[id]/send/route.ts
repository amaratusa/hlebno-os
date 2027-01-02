export const dynamic = "force-dynamic";
import { NextResponse } from "next/server";
import { requireApiAuth } from "@/server/ops/api-auth";
import { sendBroadcastCampaign } from "@/server/ops/telegram-broadcasts";

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireApiAuth("marketing.edit");
  if ("res" in auth) return auth.res;

  const { id } = await params;
  const result = await sendBroadcastCampaign(id);
  if ("error" in result && typeof result.error === "string") {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return NextResponse.json(result);
}
