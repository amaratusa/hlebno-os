export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { requireApiAuth } from "@/server/ops/api-auth";
import { generateBankCsv } from "@/server/ops/bank";

export async function GET(req: NextRequest) {
  const auth = await requireApiAuth("finance.view");
  if ("res" in auth) return auth.res;
  const sp = req.nextUrl.searchParams;
  const csv = await generateBankCsv(auth.ctx, {
    from: sp.get("from") ?? undefined,
    to: sp.get("to") ?? undefined,
    accountId: sp.get("accountId") ?? undefined,
  });
  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="sberbank_statement.csv"',
      "Cache-Control": "no-store",
    },
  });
}
