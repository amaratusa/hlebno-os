"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, ChevronLeft, Download, FileText, ListChecks, Pencil, Plus, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EmptyState, Metric, PageHeader, Pill, Section } from "@/components/kit/page";
import { DataTable } from "@/components/kit/data-table";
import { EntityFormDialog } from "@/components/kit/entity-form";
import { useConfirm } from "@/components/kit/confirm";
import { PAYMENT_TONE, PROJECT_TONE, TASK_TONE } from "@/components/kit/tones";
import { BarsChart } from "@/components/charts/charts";
import { PaymentsDialog } from "./payments-dialog";
import { Attachments } from "@/components/kit/attachments";
import { BUDGET_ITEM_STATUS_LABELS, FUNDING_SOURCE_LABELS, PAYMENT_STATUS_LABELS, PROJECT_STATUS_LABELS, TASK_STATUS_LABELS, options } from "@/lib/labels";
import { warningText } from "@/lib/calc/budget";
import { formatDate, todayMsk } from "@/lib/dates";
import { formatRub } from "@/lib/money";
import { api, ApiError } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import type { getProject } from "@/server/services/opening";
import { itemFields, projectFields, taskFields } from "../fields";

type Data = Awaited<ReturnType<typeof getProject>>;
type Item = Data["items"][number];
type Task = Data["tasks"][number];
type Opt = { value: string; label: string }[];

export function ProjectView(props: {
  data: Data;
  initialTab: string;
  highlightItem: string | null;
  categories: Opt;
  entities: Opt;
  outlets: Opt;
  users: Opt;
  suppliers: Opt;
  accounts: Opt;
  perms: { edit: boolean; confirm: boolean; finance: boolean };
}) {
  const { data, perms } = props;
  const { project, summary: s } = data;
  const router = useRouter();
  const confirm = useConfirm();
  const [editProject, setEditProject] = useState(false);
  const [itemForm, setItemForm] = useState<{ open: boolean; item?: Item }>({ open: false });
  const [taskForm, setTaskForm] = useState<{ open: boolean; task?: Task }>({ open: false });
  const [paymentsFor, setPaymentsFor] = useState<Item | null>(null);
  const refresh = () => router.refresh();

  async function run(fn: () => Promise<unknown>, success: string) {
    try {
      await fn();
      toast.success(success);
      refresh();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Ошибка");
    }
  }

  const today = todayMsk();
  const checklists = [...new Set(data.tasks.map((t) => t.checklist))];
  const exportUrl = (format: "xlsx" | "pdf") => `/api/v1/export/budget?projectId=${project.id}&format=${format}`;

  return (
    <>
      <Link href="/opening" className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"><ChevronLeft className="size-3" /> Все проекты</Link>
      <PageHeader
        title={project.name}
        eyebrow={<Pill tone={PROJECT_TONE[project.status]}>{PROJECT_STATUS_LABELS[project.status]}</Pill>}
        description={<>{project.city}{project.address ? `, ${project.address}` : " · адрес уточняется"} · {project.targetDate ? `открытие ${formatDate(project.targetDate)}` : "дата открытия не задана"} · {project.legalEntity.name}</>}
        actions={
          <>
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button variant="outline" size="sm"><Download /> Экспорт</Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem asChild><a href={exportUrl("xlsx")}>Смета в Excel</a></DropdownMenuItem>
                <DropdownMenuItem asChild><a href={exportUrl("pdf")}>Смета в PDF</a></DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            {perms.edit && <Button variant="outline" size="sm" onClick={() => setEditProject(true)}><Pencil /> Изменить</Button>}
            {perms.edit && (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Удалить проект"
                onClick={async () => {
                  if (await confirm({ title: "Удалить проект?", description: "Смета, задачи и неподтверждённые оплаты будут удалены. Проекты с подтверждёнными оплатами удалить нельзя.", confirmLabel: "Удалить", destructive: true })) {
                    try {
                      await api("DELETE", `/projects/${project.id}`);
                      toast.success("Проект удалён");
                      router.push("/opening");
                    } catch (e) {
                      toast.error(e instanceof ApiError ? e.message : "Ошибка");
                    }
                  }
                }}
              >
                <Trash2 />
              </Button>
            )}
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Metric label="План" value={formatRub(s.planned)} hint={`${s.itemCount} позиций`} />
        <Metric label="Факт" value={formatRub(s.fact)} hint="по документам и подтверждённым оплатам" />
        <Metric label="Оплачено" value={formatRub(s.paid)} hint={s.paidPercent !== null ? `${s.paidPercent}% плана · подтверждено` : "подтверждённые оплаты"} tone="olive" />
        <Metric label="Остаток к оплате" value={formatRub(s.remaining)} hint={s.unconfirmed ? `ещё ${formatRub(s.unconfirmed)} ждут подтверждения` : undefined} />
        <Metric label="Отклонение факт − план" value={formatRub(s.variance, { sign: true })} tone={s.variance > 0 ? "danger" : "default"} hint="по позициям с известным фактом" />
        <Metric label="Лимит бюджета" value={s.limit === null ? "не задан" : formatRub(s.limit)} hint={s.limitLeft !== null ? `свободно ${formatRub(s.limitLeft)}` : undefined} tone={s.limitLeft !== null && s.limitLeft < 0 ? "danger" : "default"} />
      </div>

      {s.warnings.length > 0 && (
        <div className="mt-3 rounded-xl border border-warning/40 bg-warning-soft px-4 py-3 text-sm" role="alert">
          <div className="flex items-center gap-2 font-medium"><AlertTriangle className="size-4 text-warning" /> Превышение бюджета</div>
          <ul className="mt-1 list-disc pl-6 text-xs">
            {s.warnings.map((w, i) => <li key={i}>{warningText(w, (k) => formatRub(k))}</li>)}
          </ul>
        </div>
      )}

      <Tabs defaultValue={props.initialTab} className="mt-5">
        <TabsList>
          <TabsTrigger value="budget">Смета</TabsTrigger>
          <TabsTrigger value="planfact">План-факт</TabsTrigger>
          <TabsTrigger value="tasks">Задачи <span className="num ml-1 text-muted-foreground">{data.tasks.filter((t) => t.status === "DONE").length}/{data.tasks.length}</span></TabsTrigger>
          <TabsTrigger value="docs">Документы <span className="num ml-1 text-muted-foreground">{data.attachments.length}</span></TabsTrigger>
        </TabsList>

        <TabsContent value="budget" className="mt-3">
          <Section>
            <DataTable
              rows={data.items}
              search={(i) => `${i.name} ${i.category.name} ${i.supplier?.name ?? ""} ${i.comment ?? ""}`}
              searchPlaceholder="Поиск по смете"
              filters={[
                { key: "cat", label: "Категория", options: props.categories, get: (i) => i.categoryId },
                { key: "pay", label: "Оплата", options: options(PAYMENT_STATUS_LABELS), get: (i) => i.figures.paymentStatus },
              ]}
              toolbar={perms.edit && <Button size="sm" onClick={() => setItemForm({ open: true })}><Plus /> Позиция</Button>}
              initialSearch={props.highlightItem ? data.items.find((i) => i.id === props.highlightItem)?.name ?? "" : ""}
              empty={<EmptyState title="Смета пуста" description="Добавьте позиции: оборудование, ремонт, регистрацию ООО и т.д." action={perms.edit && <Button size="sm" onClick={() => setItemForm({ open: true })}><Plus /> Добавить позицию</Button>} />}
              onRowClick={(i) => setPaymentsFor(i)}
              columns={[
                {
                  key: "name", header: "Позиция", sort: (i) => i.name,
                  cell: (i) => (
                    <div className="min-w-[180px]">
                      <div className="font-medium">{i.name}</div>
                      <div className="text-xs text-muted-foreground">{i.category.name}{i.quantity !== 1 ? ` · ${i.quantity} ${i.unit ?? "шт"}` : ""}{i.supplier ? ` · ${i.supplier.name}` : ""}</div>
                    </div>
                  ),
                },
                { key: "planned", header: "План", align: "right", sort: (i) => i.figures.planned, cell: (i) => formatRub(i.figures.planned) },
                { key: "fact", header: "Факт", align: "right", sort: (i) => i.figures.fact, cell: (i) => <span className={cn(i.figures.overBudget > 0 && "text-destructive")}>{formatRub(i.figures.fact)}</span> },
                { key: "paid", header: "Оплачено", align: "right", sort: (i) => i.figures.paid, cell: (i) => formatRub(i.figures.paid), hideSm: true },
                { key: "pay", header: "Оплата", sort: (i) => i.figures.paymentStatus, cell: (i) => <Pill tone={PAYMENT_TONE[i.figures.paymentStatus]}>{PAYMENT_STATUS_LABELS[i.figures.paymentStatus]}</Pill> },
                { key: "status", header: "Статус", hideSm: true, sort: (i) => i.status, cell: (i) => <span className="text-xs">{BUDGET_ITEM_STATUS_LABELS[i.status]}</span> },
                { key: "funding", header: "Источник", hideSm: true, cell: (i) => <span className="text-xs text-muted-foreground">{FUNDING_SOURCE_LABELS[i.fundingSource]}</span> },
                { key: "resp", header: "Ответственный", hideSm: true, cell: (i) => <span className="text-xs">{i.responsible?.name ?? "—"}</span> },
                { key: "due", header: "Срок", hideSm: true, sort: (i) => i.dueDate ?? i.deliveryDate, cell: (i) => <span className={cn("num text-xs", i.dueDate && i.dueDate < today && i.figures.paymentStatus !== "PAID" && "text-destructive")}>{formatDate(i.dueDate ?? i.deliveryDate)}</span> },
              ]}
              actions={[
                { label: "Оплаты", onSelect: (i) => setPaymentsFor(i) },
                { label: "Изменить", onSelect: (i) => setItemForm({ open: true, item: i }), hidden: () => !perms.edit },
                {
                  label: "Удалить", destructive: true, separatorBefore: true, hidden: () => !perms.edit,
                  onSelect: async (i) => {
                    if (await confirm({ title: `Удалить «${i.name}»?`, description: "Позицию с подтверждёнными оплатами удалить нельзя — переведите её в статус «Отменено».", confirmLabel: "Удалить", destructive: true })) {
                      await run(() => api("DELETE", `/budget-items/${i.id}`), "Позиция удалена");
                    }
                  },
                },
              ]}
              footer={
                data.items.length > 0 && (
                  <tr className="border-t bg-muted/30 text-sm font-semibold">
                    <td className="px-3 py-2">Итого</td>
                    <td className="num px-3 py-2 text-right">{formatRub(s.planned)}</td>
                    <td className="num px-3 py-2 text-right">{formatRub(s.fact)}</td>
                    <td className="num hidden px-3 py-2 text-right md:table-cell">{formatRub(s.paid)}</td>
                    <td colSpan={6} />
                  </tr>
                )
              }
            />
          </Section>
          <p className="mt-2 text-xs text-muted-foreground">Оплата учитывается только после подтверждения. Плановые суммы не считаются оплаченными.</p>
        </TabsContent>

        <TabsContent value="planfact" className="mt-3 grid gap-4 lg:grid-cols-5">
          <Section title="По категориям" className="lg:col-span-3">
            {s.byCategory.length === 0 ? <EmptyState title="Нет позиций" /> : (
              <div className="p-3">
                <BarsChart
                  layout="vertical"
                  height={Math.max(160, s.byCategory.length * 44)}
                  data={s.byCategory.map((c) => ({ label: c.name, planned: c.planned, fact: c.fact, paid: c.paid }))}
                  bars={[{ key: "planned", name: "План", color: "var(--chart-3)" }, { key: "fact", name: "Факт", color: "var(--chart-2)" }, { key: "paid", name: "Оплачено", color: "var(--chart-1)" }]}
                />
              </div>
            )}
          </Section>
          <Section title="Отклонения" className="lg:col-span-2">
            <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="px-3 py-2 font-medium">Категория</th><th className="px-3 py-2 text-right font-medium">План</th><th className="px-3 py-2 text-right font-medium">Факт − план</th></tr></thead>
              <tbody>
                {s.byCategory.map((c) => (
                  <tr key={c.categoryId} className="border-b last:border-0">
                    <td className="px-3 py-2">{c.name}</td>
                    <td className="num px-3 py-2 text-right">{formatRub(c.planned)}</td>
                    <td className={cn("num px-3 py-2 text-right", c.variance > 0 ? "text-destructive" : "text-muted-foreground")}>{formatRub(c.variance, { sign: true })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </Section>
        </TabsContent>

        <TabsContent value="tasks" className="mt-3">
          <Section title="Чек-листы и задачи" actions={perms.edit && <Button size="sm" onClick={() => setTaskForm({ open: true })}><Plus /> Задача</Button>}>
            {data.tasks.length === 0 ? <EmptyState icon={<ListChecks />} title="Задач нет" /> : (
              <div className="divide-y">
                {checklists.map((cl) => (
                  <div key={cl} className="py-2">
                    <div className="px-4 pb-1 text-xs font-medium text-muted-foreground">{cl}</div>
                    <ul>
                      {data.tasks.filter((t) => t.checklist === cl).map((t) => (
                        <li key={t.id} className="group flex items-center gap-3 px-4 py-1.5 hover:bg-muted/40">
                          <Checkbox
                            checked={t.status === "DONE"}
                            disabled={!perms.edit}
                            aria-label={`Отметить «${t.title}»`}
                            onCheckedChange={(c) => run(() => api("PATCH", `/tasks/${t.id}`, { status: c ? "DONE" : "TODO" }), c ? "Задача выполнена" : "Задача возвращена в работу")}
                          />
                          <button type="button" className={cn("min-w-0 flex-1 truncate text-left text-sm", t.status === "DONE" && "text-muted-foreground line-through")} onClick={() => perms.edit && setTaskForm({ open: true, task: t })}>{t.title}</button>
                          {t.assignee && <span className="hidden text-xs text-muted-foreground sm:inline">{t.assignee.name}</span>}
                          {t.status !== "DONE" && t.status !== "TODO" && <Pill tone={TASK_TONE[t.status]}>{TASK_STATUS_LABELS[t.status]}</Pill>}
                          <span className={cn("num w-20 text-right text-xs", t.dueDate && t.dueDate < today && t.status !== "DONE" ? "text-destructive" : "text-muted-foreground")}>{t.dueDate ? formatDate(t.dueDate) : ""}</span>
                          {perms.edit && (
                            <Button variant="ghost" size="icon-xs" className="opacity-0 group-hover:opacity-100" aria-label="Удалить задачу"
                              onClick={async () => { if (await confirm({ title: "Удалить задачу?", confirmLabel: "Удалить", destructive: true })) await run(() => api("DELETE", `/tasks/${t.id}`), "Задача удалена"); }}>
                              <Trash2 />
                            </Button>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </Section>
        </TabsContent>

        <TabsContent value="docs" className="mt-3">
          <Section title="Документы и фотографии" description="Договоры, счета, акты, фото помещения. До 15 МБ, PDF, изображения, Office, CSV.">
            <Attachments
              entityType="project"
              entityId={project.id}
              items={data.attachments.map((a) => ({ ...a, label: a.entityType === "budgetItem" ? data.items.find((i) => i.id === a.entityId)?.name : undefined }))}
              canEdit={perms.edit}
              icon={<FileText />}
              uploadIcon={<Upload />}
            />
          </Section>
        </TabsContent>
      </Tabs>

      <EntityFormDialog
        open={editProject}
        onOpenChange={setEditProject}
        title="Проект открытия"
        fields={projectFields(props.entities, props.outlets)}
        initial={project}
        onSubmit={async (payload) => { await api("PATCH", `/projects/${project.id}`, payload); toast.success("Проект сохранён"); refresh(); }}
      />
      <EntityFormDialog
        open={itemForm.open}
        onOpenChange={(o) => setItemForm((f) => ({ ...f, open: o }))}
        title={itemForm.item ? "Позиция сметы" : "Новая позиция сметы"}
        fields={itemFields(props.categories, props.suppliers, props.users)}
        initial={itemForm.item ?? { status: "PLANNED", fundingSource: "UNDEFINED", quantity: 1 }}
        onSubmit={async (payload) => {
          if (itemForm.item) await api("PATCH", `/budget-items/${itemForm.item.id}`, payload);
          else await api("POST", `/projects/${project.id}/items`, payload);
          toast.success("Позиция сохранена");
          refresh();
        }}
      />
      <EntityFormDialog
        open={taskForm.open}
        onOpenChange={(o) => setTaskForm((f) => ({ ...f, open: o }))}
        title={taskForm.task ? "Задача" : "Новая задача"}
        fields={taskFields(props.users, checklists)}
        initial={taskForm.task ?? { status: "TODO", checklist: checklists[0] ?? "Общее" }}
        onSubmit={async (payload) => {
          if (taskForm.task) await api("PATCH", `/tasks/${taskForm.task.id}`, payload);
          else await api("POST", `/projects/${project.id}/tasks`, payload);
          toast.success("Задача сохранена");
          refresh();
        }}
      />
      <PaymentsDialog item={paymentsFor} onClose={() => setPaymentsFor(null)} accounts={props.accounts} perms={perms} attachments={data.attachments.filter((a) => a.entityType === "budgetItem" && a.entityId === paymentsFor?.id)} onChanged={refresh} />
    </>
  );
}
