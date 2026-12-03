"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronLeft, ChevronRight, CookingPot, MoreHorizontal, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EmptyState, PageHeader, Pill, Section, type Tone } from "@/components/kit/page";
import { EntityFormDialog } from "@/components/kit/entity-form";
import { useConfirm } from "@/components/kit/confirm";
import { api } from "@/lib/api-client";
import { formatRub } from "@/lib/money";
import { addDays, formatDate, todayMsk } from "@/lib/dates";
import { formatQty, PRODUCTION_STATUS_LABELS } from "@/lib/labels";
import { cn } from "@/lib/utils";

type Opt = { value: string; label: string };
type St = keyof typeof PRODUCTION_STATUS_LABELS;
interface Task {
  id: string; date: string; status: St; plannedQty: number; actualQty: number | null; defectQty: number; batchCode: string | null; batchCostKop: number | null; unitCostKop: number | null;
  comment: string | null; legalEntityId: string; warehouseId: string; recipeId: string; assigneeId: string | null;
  recipe: { name: string; version: number }; warehouse: { name: string }; assignee: { name: string } | null;
}
interface Need { warehouse: { id: string; name: string }; itemId: string; name: string; unit: string; qtyMilli: number; onHandMilli: number; shortageMilli: number }
const TONE: Record<St, Tone> = { PLANNED: "neutral", IN_PROGRESS: "info", DONE: "olive", CANCELLED: "danger" };
const WD = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

export function ProductionView({ from, tasks, needs, recipes, entities, warehouses, users, canEdit, showCost }: {
  from: string; tasks: Task[]; needs: Need[]; recipes: Opt[]; entities: Opt[]; warehouses: (Opt & { legalEntityId: string })[]; users: Opt[]; canEdit: boolean; showCost: boolean;
}) {
  const router = useRouter();
  const confirm = useConfirm();
  const [form, setForm] = useState<Task | { date: string } | null>(null);
  const [done, setDone] = useState<Task | null>(null);
  const today = todayMsk();
  const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));
  const canPlan = canEdit && recipes.length > 0 && warehouses.length > 0;
  const status = async (t: Task, s: string, msg: string) => {
    try { await api("POST", `/production/${t.id}/status`, { status: s }); toast.success(msg); router.refresh(); } catch (e) { toast.error(e instanceof Error ? e.message : "Ошибка"); }
  };
  const total = tasks.filter((t) => t.status !== "CANCELLED").reduce((s, t) => s + t.plannedQty, 0);
  const shortages = needs.filter((n) => n.shortageMilli > 0);

  return (
    <>
      <PageHeader
        title="Производство"
        description="План выпуска по дням, задания пекарям, выпуск с фиксацией брака и автоматическим списанием сырья по техкарте."
        actions={
          <>
            <div className="flex items-center gap-1">
              <Button size="icon" variant="outline" aria-label="Предыдущая неделя" asChild><Link href={`/production?week=${addDays(from, -7)}`}><ChevronLeft /></Link></Button>
              <Button size="sm" variant="outline" asChild><Link href="/production">Эта неделя</Link></Button>
              <Button size="icon" variant="outline" aria-label="Следующая неделя" asChild><Link href={`/production?week=${addDays(from, 7)}`}><ChevronRight /></Link></Button>
            </div>
            {canPlan && <Button size="sm" onClick={() => setForm({ date: today >= from && today <= days[6] ? today : from })}><Plus /> Задание</Button>}
          </>
        }
      />
      <p className="-mt-2 mb-4 text-sm text-muted-foreground">Неделя {formatDate(from)} — {formatDate(days[6])} · запланировано изделий: <b className="num text-foreground">{total}</b></p>
      {recipes.length === 0 ? (
        <Section padded><EmptyState icon={<CookingPot />} title="Нет техкарт для планирования" description="Производственные задания создаются по технологическим картам. Сначала заведите техкарту и склад." /></Section>
      ) : (
        <div className="grid gap-4 xl:grid-cols-[1fr_320px]">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-cols-7">
            {days.map((d, i) => {
              const list = tasks.filter((t) => t.date === d);
              return (
                <div key={d} className={cn("flex min-h-32 flex-col rounded-xl border bg-card", d === today && "border-olive")}>
                  <div className="flex items-center justify-between border-b px-3 py-2 text-sm">
                    <span className="font-medium">{WD[i]} <span className="num text-muted-foreground">{formatDate(d).slice(0, 5)}</span></span>
                    {canPlan && <Button size="icon" variant="ghost" className="size-7" aria-label="Добавить задание" onClick={() => setForm({ date: d })}><Plus /></Button>}
                  </div>
                  <div className="flex-1 space-y-2 p-2">
                    {list.length === 0 && <p className="px-1 py-2 text-xs text-muted-foreground">Нет заданий</p>}
                    {list.map((t) => (
                      <div key={t.id} className={cn("rounded-lg border p-2 text-sm", t.status === "CANCELLED" && "opacity-60")}>
                        <div className="flex items-start justify-between gap-1">
                          <div className="min-w-0">
                            <div className="truncate font-medium">{t.recipe.name}</div>
                            <div className="num text-xs text-muted-foreground">
                              {t.status === "DONE" ? `выпуск ${t.actualQty ?? 0} из ${t.plannedQty}${t.defectQty ? `, брак ${t.defectQty}` : ""}` : `план ${t.plannedQty} шт`}
                            </div>
                          </div>
                          {canEdit && t.status !== "DONE" && (
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild><Button size="icon" variant="ghost" className="size-7 shrink-0" aria-label="Действия"><MoreHorizontal /></Button></DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                {t.status === "PLANNED" && <DropdownMenuItem onSelect={() => status(t, "IN_PROGRESS", "Задание в работе")}>Начать</DropdownMenuItem>}
                                {(t.status === "PLANNED" || t.status === "IN_PROGRESS") && <DropdownMenuItem onSelect={() => setDone(t)}>Выпуск…</DropdownMenuItem>}
                                {t.status === "PLANNED" && <DropdownMenuItem onSelect={() => setForm(t)}>Изменить</DropdownMenuItem>}
                                {t.status === "CANCELLED" && <DropdownMenuItem onSelect={() => status(t, "PLANNED", "Возвращено в план")}>Вернуть в план</DropdownMenuItem>}
                                {(t.status === "PLANNED" || t.status === "IN_PROGRESS") && <DropdownMenuItem onSelect={() => status(t, "CANCELLED", "Задание отменено")}>Отменить</DropdownMenuItem>}
                                {(t.status === "PLANNED" || t.status === "CANCELLED") && (
                                  <>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem variant="destructive" onSelect={async () => {
                                      if (!(await confirm({ title: "Удалить задание?", confirmLabel: "Удалить", destructive: true }))) return;
                                      await api("DELETE", `/production/${t.id}`); router.refresh();
                                    }}>Удалить</DropdownMenuItem>
                                  </>
                                )}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          )}
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1">
                          <Pill tone={TONE[t.status]}>{PRODUCTION_STATUS_LABELS[t.status]}</Pill>
                          {t.assignee && <span className="truncate text-xs text-muted-foreground">{t.assignee.name}</span>}
                        </div>
                        {showCost && t.unitCostKop != null && <div className="num mt-1 text-xs text-muted-foreground">себест. {formatRub(t.unitCostKop)}/шт{t.batchCode ? ` · ${t.batchCode}` : ""}</div>}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
          <Section padded title="Потребность в сырье" description="По незавершённым заданиям этой недели." className="xl:self-start">
            {needs.length === 0 ? <p className="text-sm text-muted-foreground">Нет запланированных заданий.</p> : (
              <>
                <ul className="divide-y text-sm">
                  {needs.map((n) => (
                    <li key={`${n.warehouse.id}:${n.itemId}`} className="flex items-center justify-between gap-2 py-1.5">
                      <span className="min-w-0 truncate">{n.name}<span className="block truncate text-xs text-muted-foreground">{n.warehouse.name}</span></span>
                      <span className="num shrink-0 text-right">{formatQty(n.qtyMilli, n.unit)}{n.shortageMilli > 0 && <div className="text-xs text-destructive">не хватает {formatQty(n.shortageMilli)}</div>}</span>
                    </li>
                  ))}
                </ul>
                {shortages.length > 0 && <Button size="sm" variant="outline" className="mt-3 w-full" asChild><Link href="/purchasing/recommendations">Рекомендации к закупке</Link></Button>}
              </>
            )}
          </Section>
        </div>
      )}
      <EntityFormDialog
        open={form !== null}
        onOpenChange={(o) => !o && setForm(null)}
        title={form && "id" in form ? "Изменить задание" : "Новое производственное задание"}
        fields={[
          { name: "recipeId", label: "Техкарта", type: "select", required: true, options: recipes, wide: true },
          { name: "date", label: "Дата", type: "date", required: true },
          { name: "plannedQty", label: "Количество, шт", type: "integer", required: true, suffix: "шт" },
          ...(entities.length > 1 ? [{ name: "legalEntityId", label: "Юрлицо", type: "select" as const, required: true, options: entities }] : []),
          { name: "warehouseId", label: "Склад (сырьё и выпуск)", type: "select", required: true, options: warehouses },
          { name: "assigneeId", label: "Пекарь", type: "select", options: users, allowEmpty: true, emptyLabel: "Не назначен" },
          { name: "comment", label: "Комментарий", type: "text", wide: true },
        ]}
        initial={form ? { legalEntityId: entities[0]?.value, warehouseId: warehouses[0]?.value, ...form } : {}}
        onSubmit={async (p) => {
          const body = { ...p, legalEntityId: p.legalEntityId ?? warehouses.find((w) => w.value === p.warehouseId)?.legalEntityId };
          if (form && "id" in form) await api("PATCH", `/production/${form.id}`, body);
          else await api("POST", "/production", body);
          toast.success("Сохранено");
          router.refresh();
        }}
      />
      <EntityFormDialog
        open={done !== null}
        onOpenChange={(o) => !o && setDone(null)}
        title={done ? `Выпуск: ${done.recipe.name}` : ""}
        description="Сырьё спишется со склада по техкарте пропорционально выпуску вместе с браком. Если сырья не хватает, выпуск не проведётся."
        submitLabel="Провести выпуск"
        fields={[
          { name: "actualQty", label: "Годных, шт", type: "integer", required: true, suffix: "шт" },
          { name: "defectQty", label: "Брак, шт", type: "integer", suffix: "шт" },
          { name: "batchCode", label: "Номер партии", type: "text" },
          { name: "writeOffRaw", label: "Списать сырьё со склада", type: "checkbox" },
        ]}
        initial={done ? { actualQty: done.plannedQty, defectQty: 0, writeOffRaw: true } : {}}
        onSubmit={async (p) => {
          await api("POST", `/production/${done!.id}/complete`, { ...p, defectQty: p.defectQty ?? 0 });
          toast.success("Выпуск проведён");
          router.refresh();
        }}
      />
    </>
  );
}
