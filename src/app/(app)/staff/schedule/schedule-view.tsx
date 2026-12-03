"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CalendarDays, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader, Section } from "@/components/kit/page";
import { EntityFormDialog } from "@/components/kit/entity-form";
import { useConfirm } from "@/components/kit/confirm";
import { api } from "@/lib/api-client";
import { addDays, formatDate, todayMsk } from "@/lib/dates";
import { options, SHIFT_STATUS_LABELS } from "@/lib/labels";
import { shiftMinutes } from "@/lib/calc/payroll";
import { cn } from "@/lib/utils";

type Opt = { value: string; label: string };
interface Shift { id: string; employeeId: string; outletId: string | null; date: string; startTime: string; endTime: string; breakMinutes: number; status: keyof typeof SHIFT_STATUS_LABELS; comment: string | null; checkInAt?: string | null; checkOutAt?: string | null; checkInSource?: string | null }
type FormShift = Partial<Shift> & { checkIn?: string | null; checkOut?: string | null };

const hm = (iso: string | null | undefined) => iso ? new Date(iso).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" }) : null;
/** Минуты опоздания относительно начала смены (МСК); null — нет отметки. */
function lateMin(s: Shift) {
  if (!s.checkInAt) return null;
  const planned = new Date(`${s.date}T${s.startTime}:00+03:00`).getTime();
  return Math.max(0, Math.round((new Date(s.checkInAt).getTime() - planned) / 60000));
}
const WD = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

export function ScheduleView({ from, shifts, employees, outlets, canEdit }: { from: string; shifts: Shift[]; employees: Opt[]; outlets: Opt[]; canEdit: boolean }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [form, setForm] = useState<FormShift | null>(null);
  const openShift = (s: Shift) => setForm({ ...s, checkIn: hm(s.checkInAt), checkOut: hm(s.checkOutAt) });
  const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));
  const today = todayMsk();
  const hours = (e: string) => shifts.filter((s) => s.employeeId === e && s.status !== "ABSENT").reduce((m, s) => m + shiftMinutes(s.startTime, s.endTime, s.breakMinutes), 0) / 60;

  return (
    <>
      <PageHeader
        title="График смен"
        description={`Неделя ${formatDate(from)} — ${formatDate(days[6])}. Отметьте смену «отработана» — она попадёт в табель. Под временем смены — фактический приход: сотрудник отмечает его сам в «Мой заработок», руководитель может поправить.`}
        actions={
          <>
            <Button size="icon" variant="outline" aria-label="Предыдущая неделя" asChild><Link href={`/staff/schedule?week=${addDays(from, -7)}`}><ChevronLeft /></Link></Button>
            <Button size="sm" variant="outline" asChild><Link href="/staff/schedule">Эта неделя</Link></Button>
            <Button size="icon" variant="outline" aria-label="Следующая неделя" asChild><Link href={`/staff/schedule?week=${addDays(from, 7)}`}><ChevronRight /></Link></Button>
            {canEdit && employees.length > 0 && <Button size="sm" onClick={() => setForm({ date: today, startTime: "07:00", endTime: "19:00", breakMinutes: 60, status: "PLANNED" })}><Plus /> Смена</Button>}
          </>
        }
      />
      {employees.length === 0 ? (
        <Section padded><EmptyState icon={<CalendarDays />} title="Нет активных сотрудников" description="Добавьте сотрудников во вкладке «Сотрудники»." /></Section>
      ) : (
        <Section>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] table-fixed text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr className="border-b">
                  <th className="w-52 px-3 py-2 text-left font-medium">Сотрудник</th>
                  {days.map((d, i) => <th key={d} className={cn("px-1 py-2 text-center font-medium", d === today && "text-olive")}>{WD[i]} {formatDate(d).slice(0, 5)}</th>)}
                  <th className="w-16 px-2 py-2 text-right font-medium">Часы</th>
                </tr>
              </thead>
              <tbody>
                {employees.map((e) => (
                  <tr key={e.value} className="border-b last:border-0">
                    <td className="truncate px-3 py-2">{e.label}</td>
                    {days.map((d) => {
                      const list = shifts.filter((s) => s.employeeId === e.value && s.date === d);
                      return (
                        <td key={d} className="px-1 py-1 align-top">
                          <div className="flex min-h-10 flex-col gap-1">
                            {list.map((s) => (
                              <button key={s.id} type="button" disabled={!canEdit} onClick={() => openShift(s)}
                                className={cn("num rounded-md border px-1.5 py-1 text-left text-xs", s.status === "DONE" ? "border-olive/40 bg-olive/10" : s.status === "ABSENT" ? "border-destructive/40 bg-destructive/10 line-through" : "bg-muted/50")}>
                                {s.startTime}–{s.endTime}
                                {s.checkInAt && (() => { const l = lateMin(s)!; return <div className={cn("text-[10px]", l > 5 ? "text-[color:var(--warning)]" : "text-muted-foreground")}>приход {hm(s.checkInAt)}{l > 5 ? ` · +${l} мин` : ""}{s.checkInSource === "DEMO" ? " · демо" : ""}</div>; })()}
                                {!s.checkInAt && s.status !== "ABSENT" && s.date <= today && <div className="text-[10px] text-muted-foreground">без отметки</div>}
                              </button>
                            ))}
                            {canEdit && list.length === 0 && (
                              <button type="button" aria-label="Добавить смену" onClick={() => setForm({ employeeId: e.value, date: d, startTime: "07:00", endTime: "19:00", breakMinutes: 60, status: "PLANNED" })}
                                className="h-8 rounded-md border border-dashed text-muted-foreground opacity-40 hover:opacity-100">+</button>
                            )}
                          </div>
                        </td>
                      );
                    })}
                    <td className="num px-2 py-2 text-right">{hours(e.value).toLocaleString("ru-RU", { maximumFractionDigits: 1 })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}
      <EntityFormDialog
        open={form !== null}
        onOpenChange={(o) => !o && setForm(null)}
        title={form?.id ? "Смена" : "Новая смена"}
        fields={[
          { name: "employeeId", label: "Сотрудник", type: "select", required: true, options: employees, wide: true },
          { name: "date", label: "Дата", type: "date", required: true },
          { name: "outletId", label: "Точка", type: "select", options: outlets, allowEmpty: true, emptyLabel: "Как у сотрудника" },
          { name: "startTime", label: "Начало", type: "time", required: true },
          { name: "endTime", label: "Окончание", type: "time", required: true, hint: "Ночная смена — окончание раньше начала" },
          { name: "breakMinutes", label: "Перерыв, мин", type: "integer", suffix: "мин" },
          { name: "status", label: "Статус", type: "select", required: true, options: options(SHIFT_STATUS_LABELS) },
          { name: "comment", label: "Комментарий", type: "text", wide: true },
          ...(form?.id ? [
            { name: "checkIn", label: "Факт. приход", type: "time" as const, hint: "Опоздание — позже начала более чем на 5 мин" },
            { name: "checkOut", label: "Факт. уход", type: "time" as const },
          ] : []),
        ]}
        initial={(form ?? {}) as never}
        onSubmit={async (p) => {
          const { checkIn, checkOut, ...rest } = p as FormShift;
          const body = { ...rest, breakMinutes: rest.breakMinutes ?? 0 };
          if (form?.id) {
            await api("PATCH", `/shifts/${form.id}`, body);
            if (body.status !== "ABSENT" && ((checkIn ?? null) !== (form.checkIn ?? null) || (checkOut ?? null) !== (form.checkOut ?? null))) {
              await api("PATCH", `/attendance/shifts/${form.id}`, { checkIn: checkIn || null, checkOut: checkOut || null });
            }
          } else await api("POST", "/shifts", body);
          toast.success("Смена сохранена");
          router.refresh();
        }}
      >
        {form?.id && (
          <Button type="button" variant="ghost" className="justify-self-start text-destructive sm:col-span-2" onClick={async () => {
            if (!(await confirm({ title: "Удалить смену?", confirmLabel: "Удалить", destructive: true }))) return;
            await api("DELETE", `/shifts/${form.id}`); setForm(null); router.refresh();
          }}>Удалить смену</Button>
        )}
      </EntityFormDialog>
    </>
  );
}
