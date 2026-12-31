import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getServerCtx } from "@/server/auth/server-ctx";
import { getCandidatesDashboard } from "@/server/ops/candidates";
import { CandidatesView } from "./candidates-view";

export const metadata: Metadata = { title: "Кандидаты" };

export default async function CandidatesPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; vacancy?: string; source?: string; q?: string; id?: string }>;
}) {
  const ctx = await getServerCtx();
  if (!ctx || ctx.twoFactorPending) redirect("/login");
  if (!ctx.permissions.has("candidates.view")) {
    redirect("/");
  }

  const sp = await searchParams;
  const initial = await getCandidatesDashboard(ctx, {
    status: sp.status,
    vacancy: sp.vacancy,
    source: sp.source,
    q: sp.q,
  });

  return (
    <CandidatesView
      initial={initial}
      canEdit={ctx.permissions.has("candidates.edit")}
      initialStatus={sp.status ?? "ALL"}
      initialVacancy={sp.vacancy ?? "ALL"}
      initialSource={sp.source ?? "ALL"}
      initialQ={sp.q ?? ""}
      initialSelectedId={sp.id ?? null}
    />
  );
}
