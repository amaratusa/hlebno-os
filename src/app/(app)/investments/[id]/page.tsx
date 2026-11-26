import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { getParticipant } from "@/server/services/investments";
import { listLegalEntities } from "@/server/services/org";
import { orNotFound } from "@/server/page-utils";
import { ParticipantView } from "./participant-view";

export const metadata: Metadata = { title: "Участник" };

export default async function ParticipantPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePagePerm("investments.view");
  const { id } = await params;
  const [data, entities] = await Promise.all([orNotFound(getParticipant(ctx, id)), listLegalEntities(ctx)]);
  return <ParticipantView data={data} entities={entities.map((e) => ({ value: e.id, label: e.name }))} canEdit={can(ctx, "investments.edit")} />;
}
