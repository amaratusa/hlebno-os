export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { requireApiAuth } from "@/server/ops/api-auth";
import { generate1CClientBankExchange } from "@/server/ops/bank";

export async function GET(req: NextRequest) {
  const auth = await requireApiAuth("finance.view");
  if ("res" in auth) return auth.res;
  const sp = req.nextUrl.searchParams;
  const txt = await generate1CClientBankExchange(auth.ctx, {
    from: sp.get("from") ?? undefined,
    to: sp.get("to") ?? undefined,
    accountId: sp.get("accountId") ?? undefined,
  });
  return new NextResponse(txt, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Disposition": 'attachment; filename="1c_to_kl.txt"',
      "Cache-Control": "no-store",
    },
  });
}
