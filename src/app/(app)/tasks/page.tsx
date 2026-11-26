import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { listResource } from "@/server/services/resource";
import { workTaskDef } from "@/server/services/ops/people";
import { outletOptions, userOptions } from "@/server/options";
import { TasksView } from "./tasks-view";

export const metadata: Metadata = { title: "Задачи" };

export default async function TasksPage() {
  const ctx = await requirePagePerm("tasks.view");
  const edit = can(ctx, "tasks.edit");
  const [rows, users, outlets] = await Promise.all([listResource(ctx, workTaskDef), edit ? userOptions() : Promise.resolve([]), outletOptions(ctx)]);
  return <TasksView rows={rows as never} users={users} outlets={outlets} canEdit={edit} me={ctx.user.id} />;
}
