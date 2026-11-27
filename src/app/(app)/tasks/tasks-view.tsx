"use client";

import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ListTodo } from "lucide-react";
import { ResourceManager } from "@/components/kit/resource-manager";
import { Pill, type Tone } from "@/components/kit/page";
import { api } from "@/lib/api-client";
import { formatDate, todayMsk } from "@/lib/dates";
import { options, PRIORITY_LABELS, WORK_TASK_STATUS_LABELS } from "@/lib/labels";
import { formatRub } from "@/lib/money";
import { ROLE_METRICS } from "@/lib/calc/earnings";

type Opt = { value: string; label: string };
type St = keyof typeof WORK_TASK_STATUS_LABELS;
interface Row {
  id: string; title: string; description: string | null; status: St; priority: keyof typeof PRIORITY_LABELS; dueDate: string | null; assigneeId: string | null;
  outletId: string | null; assignee: { name: string } | null; completedAt: string | null; rewardKop: number | null; rewardStatus: "PENDING" | "CONFIRMED" | "REJECTED" | null; metricKey: string | null; [k: string]: unknown;
}
const REWARD_LABELS = { PENDING: "ждёт подтверждения", CONFIRMED: "начислено", REJECTED: "отклонено" } as const;
const TONE: Record<St, Tone> = { TODO: "neutral", IN_PROGRESS: "info", BLOCKED: "danger", DONE: "olive" };

export function TasksView({ rows, users, outlets, canEdit, me }: { rows: Row[]; users: Opt[]; outlets: Opt[]; canEdit: boolean; me: string }) {
  const router = useRouter();
  const today = todayMsk();
  const status = async (r: Row, s: St) => {
    try { await api("POST", `/work-tasks/${r.id}/status`, { status: s }); toast.success(WORK_TASK_STATUS_LABELS[s]); router.refresh(); } catch (e) { toast.error(e instanceof Error ? e.message : "Ошибка"); }
  };
  const statusActions = (["IN_PROGRESS", "DONE", "BLOCKED", "TODO"] as St[]).map((s) => ({ label: `→ ${WORK_TASK_STATUS_LABELS[s]}`, hidden: (r: Row) => r.status === s, onSelect: (r: Row) => status(r, s) }));
  return (
    <ResourceManager<Row>
      title="Задачи"
      description={canEdit ? "Операционные задачи команды: ответственный, срок, приоритет. Просроченные задачи попадают в уведомления." : "Ваши задачи. Меняйте статус по мере выполнения."}
      apiPath="/work-tasks"
      entityLabel="Задача"
      newLabel="Задача"
      rows={rows}
      canEdit={canEdit}
      extraActions={statusActions}
      createInitial={{ status: "TODO", priority: "NORMAL", assigneeId: me }}
      fields={[
        { name: "title", label: "Задача", type: "text", required: true, wide: true },
        { name: "description", label: "Описание", type: "textarea", wide: true },
        { name: "assigneeId", label: "Ответственный", type: "select", options: users, allowEmpty: true, emptyLabel: "Не назначен" },
        { name: "dueDate", label: "Срок", type: "date" },
        { name: "priority", label: "Приоритет", type: "select", required: true, options: options(PRIORITY_LABELS) },
        { name: "status", label: "Статус", type: "select", required: true, options: options(WORK_TASK_STATUS_LABELS) },
        { name: "outletId", label: "Точка", type: "select", options: outlets, allowEmpty: true, emptyLabel: "Вся сеть" },
        { name: "rewardKop", label: "Награда", type: "money", hint: "Попадёт в «Мой заработок» исполнителя после вашего подтверждения в разделе «Мотивация»" },
        { name: "metricKey", label: "Показатель роли", type: "select", options: ROLE_METRICS.filter((m) => !m.auto).map((m) => ({ value: m.key, label: m.label })), allowEmpty: true, emptyLabel: "Нет" },
      ]}
      search={(r) => `${r.title} ${r.description ?? ""} ${r.assignee?.name ?? ""}`}
      filters={[
        { key: "st", label: "Статус", options: [{ value: "open", label: "Открытые" }, ...options(WORK_TASK_STATUS_LABELS)], get: (r) => r.status, match: (r, v) => (v === "open" ? r.status !== "DONE" : r.status === v) },
        ...(canEdit ? [{ key: "who", label: "Ответственный", options: [{ value: me, label: "Мои" }, ...users.filter((u) => u.value !== me)], get: (r: Row) => r.assigneeId }] : []),
        { key: "p", label: "Приоритет", options: options(PRIORITY_LABELS), get: (r) => r.priority },
      ]}
      initialFilters={{ st: "open" }}
      empty={{ icon: <ListTodo />, title: "Задач нет", description: canEdit ? "Создайте задачу и назначьте ответственного." : "Вам пока не назначено задач." }}
      columns={[
        { key: "t", header: "Задача", sort: (r) => r.title, cell: (r) => (
          <div className="min-w-0 max-w-[420px]"><div className={r.status === "DONE" ? "truncate text-muted-foreground line-through" : "truncate font-medium"}>{r.title}</div>{r.description && <div className="truncate text-xs text-muted-foreground">{r.description}</div>}</div>
        ) },
        { key: "a", header: "Ответственный", hideSm: true, cell: (r) => r.assignee?.name ?? <span className="text-muted-foreground">—</span> },
        { key: "d", header: "Срок", sort: (r) => r.dueDate ?? "9999", cell: (r) => !r.dueDate ? <span className="text-muted-foreground">—</span> : <span className={r.status !== "DONE" && r.dueDate < today ? "num text-destructive" : "num"}>{formatDate(r.dueDate)}</span> },
        { key: "p", header: "Приоритет", hideSm: true, cell: (r) => <Pill tone={r.priority === "HIGH" ? "warning" : "neutral"}>{PRIORITY_LABELS[r.priority]}</Pill> },
        { key: "s", header: "Статус", cell: (r) => <Pill tone={TONE[r.status]}>{WORK_TASK_STATUS_LABELS[r.status]}</Pill> },
        { key: "rw", header: "Награда", align: "right", hideSm: true, cell: (r) => r.rewardKop ? <div className="flex flex-col items-end"><span className="num">+{formatRub(r.rewardKop)}</span>{r.rewardStatus && <span className="text-[11px] text-muted-foreground">{REWARD_LABELS[r.rewardStatus]}</span>}</div> : r.metricKey ? <span className="text-xs text-muted-foreground">показатель</span> : <span className="text-muted-foreground">—</span> },
      ]}
    />
  );
}
