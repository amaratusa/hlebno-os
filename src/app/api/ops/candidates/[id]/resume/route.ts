export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/server/db";
import { requireApiAuth } from "@/server/ops/api-auth";
import { getJobsFileUrl } from "@/server/site/jobs-bot";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireApiAuth("candidates.view");
  if ("res" in auth) return auth.res;

  const { id } = await context.params;
  const candidate = await db.jobCandidate.findUnique({
    where: { id },
    select: { resumeFileId: true, resumeFileKind: true },
  });
  if (!candidate?.resumeFileId) {
    return NextResponse.json({ error: "Резюме не приложено" }, { status: 404 });
  }

  const fileUrl = await getJobsFileUrl(candidate.resumeFileId);
  if (!fileUrl) {
    return NextResponse.json({ error: "Не удалось получить файл из Telegram" }, { status: 502 });
  }

  const upstream = await fetch(fileUrl, { signal: AbortSignal.timeout(10000) });
  if (!upstream.ok) {
    return NextResponse.json({ error: "Ошибка загрузки файла" }, { status: 502 });
  }

  const contentType = upstream.headers.get("content-type") || (candidate.resumeFileKind === "photo" ? "image/jpeg" : "application/octet-stream");
  const buf = await upstream.arrayBuffer();
  return new NextResponse(buf, {
    status: 200,
    headers: {
      "content-type": contentType,
      "cache-control": "private, max-age=300",
    },
  });
}
