import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { aiHistory, aiStatus } from "@/server/services/ops/ai";
import { serialize } from "@/server/services/common";
import { AiView } from "./ai-view";

export const metadata: Metadata = { title: "AI-ассистент" };

export default async function AiPage() {
  const ctx = await requirePagePerm("ai.use");
  const [status, history] = await Promise.all([aiStatus(ctx), aiHistory(ctx)]);
  return <AiView status={status} history={serialize(history) as never} canManage={ctx.user.role === "OWNER" || ctx.user.role === "CEO"} />;
}
