export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireApiAuth, toJsonSafe } from "@/server/ops/api-auth";
import { updateCandidateAction } from "@/server/ops/candidates";

const patchSchema = z.object({
  action: z.enum(["status", "notes", "invite", "reject"]).optional(),
  status: z.enum(["NEW", "INVITED", "INTERNSHIP", "REJECTED"]).optional(),
  notes: z.string().max(4000).optional(),
  interviewAt: z.string().optional(),
  interviewNote: z.string().max(500).optional(),
  notifyTelegram: z.boolean().optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireApiAuth("candidates.edit");
  if ("res" in auth) return auth.res;

  const { id } = await context.params;
  const body = await req.json().catch(() => null);
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Неверные данные запроса" }, { status: 400 });
  }

  try {
    const result = await updateCandidateAction(auth.ctx, id, parsed.data);
    return NextResponse.json(toJsonSafe(result));
  } catch (err) {
    const message = err instanceof Error ? err.message : "Ошибка обновления кандидата";
    const status = message === "Кандидат не найден" ? 404 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
