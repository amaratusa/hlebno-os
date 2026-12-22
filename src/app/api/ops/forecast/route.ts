export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { requireApiAuth } from "@/server/ops/api-auth";
import { createBakeTasksFromPlan, getSmartBakePlan } from "@/server/ops/forecast";

export async function GET(req: NextRequest) {
  const auth = await requireApiAuth("production.view");
  if ("res" in auth) return auth.res;
  const sp = req.nextUrl.searchParams;
  const data = await getSmartBakePlan(auth.ctx, {
    date: sp.get("date") ?? undefined,
    bufferPct: sp.get("bufferPct") ? Number(sp.get("bufferPct")) : undefined,
  });
  return NextResponse.json(data);
}

export async function POST(req: NextRequest) {
  const auth = await requireApiAuth("production.view");
  if ("res" in auth) return auth.res;
  const body = await req.json().catch(() => ({}));
  try {
    const res = await createBakeTasksFromPlan(auth.ctx, {
      date: String(body.date ?? ""),
      warehouseId: String(body.warehouseId ?? ""),
      items: Array.isArray(body.items) ? body.items : [],
    });
    return NextResponse.json(res, { status: 201 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Ошибка создания заданий" }, { status: 400 });
  }
}
