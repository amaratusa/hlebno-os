"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CheckCircle2, Circle, CookingPot, ListTodo, PackageOpen, Rocket, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, Pill, Progress, Section } from "@/components/kit/page";
import { BarsChart } from "@/components/charts/charts";
import { api } from "@/lib/api-client";
import { formatRub } from "@/lib/money";
import { formatDate, todayMsk } from "@/lib/dates";
import { formatQty, PRODUCTION_STATUS_LABELS, PRIORITY_LABELS } from "@/lib/labels";

export interface Ops {
  sales?: { todayKop: number; todayChecks: number; weekKop: number; prevWeekKop: number; avgCheckKop: number | null; byDay: { date: string; kop: number }[]; top: { name: string; amountKop: number; qtyMilli: number }[]; hasData: boolean };
  criticalStock?: { id: string; name: string; unit: string; onHandMilli: number; minMilli: number }[];
  orders?: { open: number; dueToday: number };
  deliveries?: number;
  production?: { total: number; done: number; items: { id: string; name: string; plannedQty: number; actualQty: number | null; status: keyof typeof PRODUCTION_STATUS_LABELS }[] };
  myTasks?: { id: string; title: string; dueDate: string | null; priority: keyof typeof PRIORITY_LABELS; status: string }[];
}
export interface Onboarding { steps: { key: string; title: string; detail: string; done: boolean; href: string; optional?: boolean }[]; done: number; total: number; complete: boolean; dismissed: boolean; canManage: boolean }

export function OnboardingBanner({ o }: { o: Onboarding }) {
  const router = useRouter();
  if (o.complete || o.dismissed) return null;
  const next = o.steps.find((s) => !s.done && !s.optional);
  return (
    <div className="mb-4 rounded-xl border border-olive/40 bg-olive/5 p-4">
      <div className="flex flex-wrap items-start gap-3">
        <Rocket className="mt-0.5 size-5 text-olive" />
        <div className="min-w-0 flex-1">
          <div className="font-medium">Первый запуск: настроено {o.done} из {o.total}</div>
          <p className="text-sm text-muted-foreground">{next ? <>Следующий шаг — {next.title.toLowerCase()}: {next.detail.toLowerCase()}.</> : "Осталось несколько необязательных шагов."}</p>
          <div className="mt-2 max-w-md"><Progress value={(o.done / o.total) * 100} /></div>
        </div>
        <div className="flex gap-2">
          {next && <Button size="sm" asChild><Link href={next.href}>Перейти</Link></Button>}
          <Button size="sm" variant="outline" asChild><Link href="/onboarding">Чек-лист</Link></Button>
          {o.canManage && <Button size="icon" variant="ghost" aria-label="Скрыть" onClick={async () => { await api("PATCH", "/settings/onboarding.dismissed", { value: true }); toast.success("Чек-лист скрыт. Вернуть — в «Настройки → Система»."); router.refresh(); }}><X /></Button>}
        </div>
      </div>
    </div>
  );
}

export function OnboardingList({ o }: { o: Onboarding }) {
  return (
    <ul className="divide-y">
      {o.steps.map((s) => (
        <li key={s.key}>
          <Link href={s.href} className="flex items-center gap-3 px-4 py-3 hover:bg-muted/40">
            {s.done ? <CheckCircle2 className="size-5 shrink-0 text-olive" /> : <Circle className="size-5 shrink-0 text-muted-foreground" />}
            <div className="min-w-0 flex-1"><div className={s.done ? "text-muted-foreground line-through" : "font-medium"}>{s.title}{s.optional && <span className="ml-1.5 text-xs font-normal text-muted-foreground">необязательно</span>}</div><div className="text-xs text-muted-foreground">{s.detail}</div></div>
            {!s.done && <span className="text-sm text-olive">Настроить →</span>}
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function SalesWidget({ s }: { s: NonNullable<Ops["sales"]> }) {
  const delta = s.prevWeekKop > 0 ? Math.round(((s.weekKop - s.prevWeekKop) / s.prevWeekKop) * 100) : null;
  return (
    <Section title="Продажи" description="Факт по чекам · 7 дней" actions={<Button asChild variant="ghost" size="sm"><Link href="/sales">Аналитика</Link></Button>}>
      {!s.hasData ? (
        <EmptyState icon={<PackageOpen />} title="Нет данных о продажах" description="Загрузите отчёт кассы в «Продажи → Чеки» или подключите iiko." />
      ) : (
        <div className="p-4">
          <div className="grid grid-cols-3 gap-2 text-sm">
            <div><div className="text-xs text-muted-foreground">Сегодня</div><div className="num font-medium">{formatRub(s.todayKop)}</div><div className="text-xs text-muted-foreground">{s.todayChecks} чеков</div></div>
            <div><div className="text-xs text-muted-foreground">7 дней</div><div className="num font-medium">{formatRub(s.weekKop)}</div>{delta !== null && <div className={delta < 0 ? "text-xs text-destructive" : "text-xs text-olive"}>{delta > 0 ? "+" : ""}{delta}% к пред. неделе</div>}</div>
            <div><div className="text-xs text-muted-foreground">Средний чек</div><div className="num font-medium">{s.avgCheckKop === null ? "—" : formatRub(s.avgCheckKop)}</div></div>
          </div>
          <div className="mt-3"><BarsChart data={s.byDay.map((d) => ({ label: formatDate(d.date).slice(0, 5), v: d.kop }))} bars={[{ key: "v", name: "Выручка", color: "var(--chart-1)" }]} height={140} /></div>
          {s.top.length > 0 && (
            <ul className="mt-2 divide-y text-sm">{s.top.map((t) => <li key={t.name} className="flex justify-between gap-2 py-1.5"><span className="truncate">{t.name}</span><span className="num shrink-0">{formatRub(t.amountKop)}</span></li>)}</ul>
          )}
        </div>
      )}
    </Section>
  );
}

export function StockWidget({ items }: { items: NonNullable<Ops["criticalStock"]> }) {
  return (
    <Section title="Критические остатки" description="Ниже минимального остатка" actions={<Button asChild variant="ghost" size="sm"><Link href="/warehouse">Склад</Link></Button>}>
      {items.length === 0 ? <EmptyState icon={<CheckCircle2 />} title="Всё в норме" description="Позиции с заданным минимумом не опускались ниже него." /> : (
        <ul className="divide-y text-sm">
          {items.slice(0, 8).map((i) => (
            <li key={i.id} className="flex items-center justify-between gap-2 px-4 py-2"><span className="truncate">{i.name}</span><span className="num shrink-0 text-destructive">{formatQty(i.onHandMilli, i.unit)} <span className="text-muted-foreground">/ {formatQty(i.minMilli)}</span></span></li>
          ))}
          <li className="px-4 py-2"><Link className="text-sm text-olive hover:underline" href="/purchasing/recommendations">Рекомендации к закупке →</Link></li>
        </ul>
      )}
    </Section>
  );
}

export function TodayWidget({ ops }: { ops: Ops }) {
  const today = todayMsk();
  const p = ops.production;
  return (
    <Section title="Сегодня" description={formatDate(today)}>
      <div className="grid grid-cols-3 gap-2 border-b p-4 text-sm">
        {ops.orders && <Link href="/orders" className="hover:underline"><div className="text-xs text-muted-foreground">Заказов в работе</div><div className="num font-medium">{ops.orders.open}</div><div className="text-xs text-muted-foreground">к сегодня: {ops.orders.dueToday}</div></Link>}
        {ops.deliveries !== undefined && <Link href="/delivery" className="hover:underline"><div className="text-xs text-muted-foreground">Доставок</div><div className="num font-medium">{ops.deliveries}</div></Link>}
        {p && <Link href="/production" className="hover:underline"><div className="text-xs text-muted-foreground">Производство</div><div className="num font-medium">{p.done}/{p.total}</div><div className="text-xs text-muted-foreground">заданий выполнено</div></Link>}
      </div>
      {p && p.items.length > 0 && (
        <ul className="divide-y border-b text-sm">
          {p.items.slice(0, 6).map((t) => <li key={t.id} className="flex items-center justify-between gap-2 px-4 py-2"><span className="flex min-w-0 items-center gap-2"><CookingPot className="size-4 shrink-0 text-muted-foreground" /><span className="truncate">{t.name}</span></span><span className="flex shrink-0 items-center gap-2"><span className="num text-muted-foreground">{t.actualQty ?? t.plannedQty} шт</span><Pill tone={t.status === "DONE" ? "olive" : t.status === "IN_PROGRESS" ? "info" : "neutral"}>{PRODUCTION_STATUS_LABELS[t.status]}</Pill></span></li>)}
        </ul>
      )}
      {ops.myTasks && (
        <div className="p-4">
          <div className="mb-2 flex items-center justify-between text-sm font-medium"><span className="flex items-center gap-1.5"><ListTodo className="size-4" /> Мои задачи</span><Link className="text-xs font-normal text-olive hover:underline" href="/tasks">Все</Link></div>
          {ops.myTasks.length === 0 ? <p className="text-sm text-muted-foreground">Открытых задач нет.</p> : (
            <ul className="space-y-1.5 text-sm">
              {ops.myTasks.map((t) => <li key={t.id} className="flex justify-between gap-2"><span className="truncate">{t.title}</span>{t.dueDate && <span className={t.dueDate < today ? "num shrink-0 text-destructive" : "num shrink-0 text-muted-foreground"}>{formatDate(t.dueDate)}</span>}</li>)}
            </ul>
          )}
        </div>
      )}
    </Section>
  );
}
