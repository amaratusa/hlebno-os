import type { Metadata } from "next";
import { requirePageAny } from "@/server/auth/server-ctx";
import { writeOffPrintData } from "@/server/services/ops/writeoffs";
import { orNotFound } from "@/server/page-utils";
import { WriteOffPrintView } from "./print-view";

export const metadata: Metadata = { title: "Печать акта списания" };

export default async function WriteOffPrintPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePageAny("warehouse.view", "warehouse.writeoff", "warehouse.edit");
  const { id } = await params;
  const data = await orNotFound(writeOffPrintData(ctx, id));
  return <WriteOffPrintView act={data.act as never} entity={data.entity as never} />;
}
