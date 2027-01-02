export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/server/db";
import { parseDateOnly, todayMsk } from "@/lib/dates";
import { primaryLegalEntityId, requireApiAuth } from "@/server/ops/api-auth";

export async function POST(req: NextRequest) {
  const auth = await requireApiAuth("production.view");
  if ("res" in auth) return auth.res;
  const body = await req.json().catch(() => ({}));
  const employeeId = String(body.employeeId ?? "");
  const dateStr = typeof body.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : todayMsk();
  const noSymptoms = Boolean(body.noSymptoms);
  const noSkinIssues = Boolean(body.noSkinIssues);
  const status = body.status === "SUSPENDED" || !noSymptoms || !noSkinIssues ? "SUSPENDED" : "ADMITTED";
  const signedBy = String(body.signedBy ?? auth.ctx.user.name).trim() || auth.ctx.user.name;

  const emp = await db.employee.findUnique({ where: { id: employeeId }, select: { id: true, fullName: true } });
  if (!emp) return NextResponse.json({ error: "Выберите сотрудника" }, { status: 400 });

  const created = await db.haccpHealthLog.create({
    data: {
      legalEntityId: primaryLegalEntityId(auth.ctx),
      employeeId: emp.id,
      employeeName: emp.fullName,
      date: parseDateOnly(dateStr),
      status,
      noSymptoms,
      noSkinIssues,
      signedBy: signedBy.slice(0, 120),
      comment: typeof body.comment === "string" && body.comment.trim() ? body.comment.trim().slice(0, 300) : null,
      createdById: auth.ctx.user.id,
    },
  });
  return NextResponse.json(created, { status: 201 });
}
