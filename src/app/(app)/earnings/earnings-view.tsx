"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { CalendarDays, CheckCircle2, ListTodo, Sparkles, Target, TrendingUp, TriangleAlert } from "lucide-react";
import { RatingsSection } from "@/components/earnings/ratings-section";
import { EmptyState, PageHeader, Pill, Progress, Section } from "@/components/kit/page";
import { EARNING_KIND_LABELS, GoalList, NormBar, rub0, type GoalView, type TodayView } from "@/components/earnings/parts";
import { formatDate, formatMonth } from "@/lib/dates";
import { formatRub } from "@/lib/money";
import { WORK_TASK_STATUS_LABELS } from "@/lib/labels";
import { cn } from "@/lib/utils";
import type { MyEarnings } from "@/server/services/earnings";
import { AttendanceWidget, MyRoleCoach } from "@/components/coach/role-coach";

type Data = MyEarnings;
const WD = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const WIN: Record<string, string> = { morning: "Утро 7–11", day: "День 11–16", evening: "Вечер 16–22" };
const MONTHS_PREP = ["январе", "феврале", "марте", "апреле", "мае", "июне", "июле", "августе", "сентябре", "октябре", "ноябре", "декабре"];

function Row({ label, value, tone, hint }: { label: string; value: number; tone?: "olive" | "danger" | "muted"; hint?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5">
      <div className="min-w-0"><div className="text-sm">{label}</div>{hint && <div className="text-xs text-muted-foreground">{hint}</div>}</div>
      <div className={cn("num shrink-0 text-sm font-medium", tone === "olive" && "text-olive", tone === "danger" && "text-destructive", tone === "muted" && "text-muted-foreground")}>{value > 0 && tone === "olive" ? "+" : ""}{formatRub(value)}</div>
    </div>
  );
}

type Weak = Data["weakSpots"];
type Focus = { label: string; windowLabel: string; mine: string; peer: string; target: string; effectKop: number; rewardKop: number; why: string | null; baseline: string; threshold: string; streak: number; streakNeeded: number; tracked: number; startedOn: string; history: { date: string; value: string; hit: boolean }[]; down: boolean };

/** «Мои слабые места / рост»: один показатель в работе, серия смен, что уже подтянуто. Тон поддерживающий, у коллег только общий уровень. */
function WeakSpotsSection({ w }: { w: Weak }) {
  if (!w.enabled && !w.focus && !w.mastered.length) return null;
  const f = w.focus as Focus | null;
  const row = (r: { label: string; windowLabel: string; mine: string; peer: string; effectKop: number }) => `${r.windowLabel.toLowerCase()}: ${r.label.toLowerCase()} ${r.mine} при ${r.peer} у коллег · ~${rub0(r.effectKop)} за смену`;
  return (
    <Section className="mt-4" title="Мои слабые места и рост" description={w.tip} padded>
      <div data-testid="weak-spots">
        {f ? (
          <div className="rounded-lg border bg-muted/30 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <Pill tone="info">в работе</Pill>
              <span className="text-sm font-medium">{f.windowLabel}: {f.label.toLowerCase()}</span>
            </div>
            <div className="mt-2 grid grid-cols-3 gap-2 text-center">
              <div className="rounded-md bg-card px-2 py-1.5"><div className="text-[11px] text-muted-foreground">У вас</div><div className="num text-base font-semibold">{f.mine}</div></div>
              <div className="rounded-md bg-card px-2 py-1.5"><div className="text-[11px] text-muted-foreground">У коллег</div><div className="num text-base font-semibold">{f.peer}</div></div>
              <div className="rounded-md bg-olive-soft px-2 py-1.5"><div className="text-[11px] text-accent-foreground">Цель</div><div className="num text-base font-semibold">{f.target}</div></div>
            </div>
            {f.why && <p className="mt-2 break-words text-xs text-muted-foreground">{f.why}</p>}
            <div className="mt-3">
              <div className="mb-1 flex items-center justify-between gap-2 text-xs"><span className="font-medium">Серия: {f.streak} из {f.streakNeeded} смен подряд на уровне {f.threshold}</span><span className="text-muted-foreground">смен под наблюдением: {f.tracked}</span></div>
              <Progress value={Math.min(100, Math.round((f.streak / Math.max(1, f.streakNeeded)) * 100))} tone={f.streak > 0 ? "olive" : "warning"} />
              {f.history.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Значения по сменам">
                  {f.history.map((h) => <span key={h.date} className={cn("num rounded-md px-1.5 py-0.5 text-[11px]", h.hit ? "bg-olive-soft text-accent-foreground" : "bg-muted text-muted-foreground")} title={formatDate(h.date)}>{formatDate(h.date).slice(0, 5)} · {h.value}</span>)}
                </div>
              )}
              {f.history.length === 0 && <p className="mt-2 text-xs text-muted-foreground">Старт был {formatDate(f.startedOn)} со значением {f.baseline}. После закрытия смены здесь появится первое значение.</p>}
            </div>
          </div>
        ) : <p className="text-sm text-muted-foreground">{w.ready ? "Сейчас задач по слабым местам нет." : `Смен с данными по чекам: ${w.shiftsWithData} из 5.`}</p>}
        {w.next.length > 0 && (
          <div className="mt-3">
            <div className="mb-1 text-xs font-medium text-muted-foreground">Дальше по очереди</div>
            <ul className="flex flex-col gap-1">{w.next.map((n) => <li key={n.key} className="flex gap-1.5 text-xs"><Target className="mt-px size-3.5 shrink-0 text-muted-foreground" aria-hidden /><span className="break-words">{row(n)}</span></li>)}</ul>
          </div>
        )}
        {w.mastered.length > 0 && (
          <div className="mt-3">
            <div className="mb-1 text-xs font-medium text-muted-foreground">Уже подтянуто</div>
            <ul className="flex flex-col gap-1">{(w.mastered as { key: string; label: string; windowLabel: string; from: string; to: string; masteredOn: string | null }[]).map((m) => <li key={m.key} className="flex gap-1.5 text-xs"><CheckCircle2 className="mt-px size-3.5 shrink-0 text-olive" aria-hidden /><span className="break-words">{m.windowLabel}: {m.label.toLowerCase()} — было {m.from}, стало {m.to}{m.masteredOn ? ` (${formatDate(m.masteredOn)})` : ""}</span></li>)}</ul>
          </div>
        )}
      </div>
    </Section>
  );
}

export function EarningsView({ data }: { data: Data }) {
  const router = useRouter();
  // Живой прогресс смены: обновляем раз в минуту, пока открыта страница.
  useEffect(() => {
    if (!data.today) return;
    const t = setInterval(() => router.refresh(), 60_000);
    return () => clearInterval(t);
  }, [data.today, router]);

  const b = data.breakdown;
  const today = data.today as TodayView | null;
  const monthName = MONTHS_PREP[Number(data.month.slice(5, 7)) - 1];
  const pctOfForecast = data.forecastKop ? Math.min(100, Math.round((data.earnedKop / data.forecastKop) * 100)) : 0;
  const extra = data.possibleKop - data.forecastKop;
  const c = data.coach;
  const maxWd = Math.max(1, ...c.byWeekday.map((d) => d.avgRevenueKop));
  const baseHint = data.pay.payMode === "SHIFT" ? `${data.shiftsWorked} ${data.shiftsWorked === 1 ? "смена" : data.shiftsWorked < 5 && data.shiftsWorked > 1 ? "смены" : "смен"} × ${rub0(data.pay.baseKop)}` : `Оклад ${rub0(data.pay.baseKop)} в месяц, пропорционально дням`;

  return (
    <div className="mx-auto w-full max-w-5xl">
      <PageHeader
        title="Мой заработок"
        eyebrow={formatMonth(data.month)}
        description="Сколько вы уже заработали в этом месяце, сколько выйдет к концу месяца и как заработать больше."
        actions={data.demo ? <Pill tone="warning">Демо-данные</Pill> : undefined}
      />

      <div className="mb-4"><AttendanceWidget /></div>

      <div className="grid gap-4 lg:grid-cols-[1.25fr_1fr]">
        <section className="min-w-0 rounded-xl border bg-card p-4 sm:p-5">
          <div className="text-xs text-muted-foreground">Заработано в {monthName}</div>
          <div className="num mt-1 text-4xl font-semibold tracking-tight sm:text-5xl">{rub0(data.earnedKop)}</div>
          <div className="mt-3"><Progress value={pctOfForecast} /></div>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <div className="rounded-lg bg-muted/50 px-3 py-2">
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground"><TrendingUp className="size-3.5" aria-hidden />Прогноз к концу месяца</div>
              <div className="num mt-0.5 text-lg font-semibold">~ {rub0(data.forecastKop)}</div>
              <div className="text-[11px] text-muted-foreground">при текущем темпе{data.shiftsLeft ? ` · ещё ~${data.shiftsLeft} смен` : ""}</div>
            </div>
            <div className="rounded-lg bg-olive-soft px-3 py-2">
              <div className="flex items-center gap-1.5 text-xs text-accent-foreground"><Sparkles className="size-3.5" aria-hidden />Можно дойти до</div>
              <div className="num mt-0.5 text-lg font-semibold">~ {rub0(data.possibleKop)}</div>
              <div className="text-[11px] text-muted-foreground">{extra > 0 ? `если выполнять цели коуча: +${rub0(extra)}` : data.cashier ? "цели коуча на смену — в блоке «Сегодня»" : "выполняйте задачи с наградой"}</div>
            </div>
          </div>
        </section>

        <Section title="Из чего складывается" description={b.pendingKop ? `Ждёт подтверждения руководителя: ${formatRub(b.pendingKop)}` : undefined} padded>
          <div className="divide-y">
            <Row label={data.pay.payMode === "SHIFT" ? "Ставка за смены" : "Оклад"} hint={baseHint} value={data.baseKop} />
            <Row label="За выполнение нормы" value={b.normKop} tone="olive" />
            <Row label="Цели коуча" value={b.goalsKop} tone="olive" />
            <Row label="Задачи с наградой" value={b.tasksKop} tone="olive" />
            {(b.metricsKop > 0 || data.metrics.length > 0) && <Row label="Показатели роли" value={b.metricsKop} tone="olive" />}
            {b.adjustKop !== 0 && <Row label="Корректировки" value={b.adjustKop} tone="olive" />}
            {b.penaltiesKop !== 0 && <Row label="Штрафы" value={b.penaltiesKop} tone="danger" />}
          </div>
          <p className="mt-2 text-[11px] text-muted-foreground">До налогов и удержаний. Итог за месяц утверждает руководитель в расчётном листе.</p>
        </Section>
      </div>

      {today && (
        <Section className="mt-4" title="Сегодня" description={`${today.receipts} чеков по вашим продажам${today.earnedKop ? ` · уже начислено +${rub0(today.earnedKop)}` : ""}${today.onCloseKop ? ` · при закрытии смены +${rub0(today.onCloseKop)}` : ""}`} padded>
          <NormBar t={today} />
          <div className="mt-4">
            <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><Sparkles className="size-3.5" aria-hidden />Цели коуча на смену</div>
            <GoalList goals={today.goals as GoalView[]} empty={c.enabled ? "Целей на сегодня нет: бюджет бонусов месяца исчерпан или коуч выключен" : "Коуч выключен руководителем"} />
          </div>
        </Section>
      )}

      <WeakSpotsSection w={data.weakSpots} />
      <RatingsSection personal className="mt-4" />

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Section title="Персональный коуч" description={c.coldStart ? `Общие правила: ${c.shifts} из ~15–20 смен для личного разбора` : `По ${c.shifts} сменам вашей истории`} actions={<Pill tone={c.usedModel ? "info" : "neutral"}>{c.usedModel ? "Текст: ИИ" : "Текст: шаблон"}</Pill>} padded>
          <p className="break-words text-sm leading-relaxed">{c.text}</p>
          {c.coldStart && <div className="mt-3 rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground">Пока смен мало, норма и цели строятся по данным точки. Чем больше смен, тем точнее коуч подстраивается под вас.</div>}
          {!c.coldStart && (
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div>
                <div className="mb-1 text-xs font-medium text-muted-foreground">Сильные стороны</div>
                <ul className="flex flex-col gap-1.5">{c.strengths.map((s) => <li key={s} className="flex gap-1.5 text-xs"><CheckCircle2 className="mt-px size-3.5 shrink-0 text-olive" aria-hidden /><span className="break-words">{s}</span></li>)}</ul>
              </div>
              <div>
                <div className="mb-1 text-xs font-medium text-muted-foreground">Где можно заработать больше</div>
                <ul className="flex flex-col gap-1.5">{c.weaknesses.length ? c.weaknesses.map((s) => <li key={s} className="flex gap-1.5 text-xs"><TriangleAlert className="mt-px size-3.5 shrink-0 text-warning" aria-hidden /><span className="break-words">{s}</span></li>) : <li className="text-xs text-muted-foreground">Явных слабых мест нет — так держать</li>}</ul>
              </div>
            </div>
          )}
          {c.shifts > 0 && (
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div>
                <div className="mb-1.5 text-xs font-medium text-muted-foreground">Средняя смена по дням недели</div>
                <div className="flex h-24 items-end gap-1.5">
                  {c.byWeekday.map((d) => (
                    <div key={d.wd} className="flex flex-1 flex-col items-center gap-1">
                      <div className="w-full rounded-sm bg-olive/70" style={{ height: `${Math.max(4, Math.round((d.avgRevenueKop / maxWd) * 72))}px`, opacity: d.shifts ? 1 : 0.2 }} title={`${WD[d.wd]}: ${rub0(d.avgRevenueKop)} · смен ${d.shifts}`} />
                      <span className="text-[10px] text-muted-foreground">{WD[d.wd]}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <div className="mb-1.5 text-xs font-medium text-muted-foreground">Средний чек: вы / коллеги</div>
                <div className="flex flex-col gap-1.5">
                  {(["morning", "day", "evening"] as const).map((k) => {
                    const me = c.byWindow[k].avgCheckKop, them = c.peerByWindow[k].avgCheckKop;
                    return (
                      <div key={k} className="flex items-center justify-between gap-2 text-xs">
                        <span className="text-muted-foreground">{WIN[k]}</span>
                        <span className="num"><span className={cn("font-medium", them && me < them * 0.95 ? "text-warning" : them && me > them * 1.05 ? "text-olive" : "")}>{me ? rub0(me) : "—"}</span><span className="text-muted-foreground"> / {them ? rub0(them) : "—"}</span></span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </Section>

        <Section title="Разборы смен" description="Итог смены и совет на завтра">
          {data.recaps.length ? (
            <ul className="divide-y">
              {data.recaps.map((r, i) => {
                const rc = r.recap as { text: string; usedModel: boolean } | null;
                return (
                  <li key={`${r.date}-${i}`} className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <CalendarDays className="size-3.5 text-muted-foreground" aria-hidden />
                      <span className="text-sm font-medium">{formatDate(r.date)}</span>
                      <Pill tone={r.revenueKop >= r.normKop ? "olive" : "neutral"}>{rub0(r.revenueKop)} / норма {rub0(r.normKop)}</Pill>
                      {rc?.usedModel ? <Pill tone="info">Текст: ИИ</Pill> : rc?.text ? <Pill tone="neutral">Текст: шаблон</Pill> : null}
                      {r.demo && <Pill tone="warning">демо</Pill>}
                    </div>
                    {rc?.text && <p className="mt-1 break-words text-xs leading-relaxed text-muted-foreground">{rc.text}</p>}
                  </li>
                );
              })}
            </ul>
          ) : <EmptyState icon={<CalendarDays />} title="Разборов пока нет" description="Разбор появится после первой закрытой смены в кассе." />}
        </Section>
      </div>

      <div className="mt-4"><MyRoleCoach /></div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Section title="Задачи с наградой" description="Отметьте задачу «Готово» в разделе «Задачи» — после подтверждения руководителем сумма попадёт в заработок.">
          {data.tasks.length ? (
            <ul className="divide-y">
              {data.tasks.map((t) => (
                <li key={t.id} className="flex items-start justify-between gap-3 px-4 py-2.5">
                  <div className="min-w-0">
                    <div className="break-words text-sm">{t.title}</div>
                    <div className="text-xs text-muted-foreground">{WORK_TASK_STATUS_LABELS[t.status as keyof typeof WORK_TASK_STATUS_LABELS]}{t.dueDate ? ` · до ${formatDate(t.dueDate)}` : ""}</div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span className="num text-sm font-medium">+{rub0(t.rewardKop ?? 0)}</span>
                    {t.rewardStatus === "PENDING" && <Pill tone="warning">ждёт подтверждения</Pill>}
                    {t.rewardStatus === "CONFIRMED" && <Pill tone="olive">начислено</Pill>}
                    {t.rewardStatus === "REJECTED" && <Pill tone="danger">отклонено</Pill>}
                  </div>
                </li>
              ))}
            </ul>
          ) : <EmptyState icon={<ListTodo />} title="Задач с наградой нет" description="Руководитель может назначить задачу с суммой — она появится здесь." />}
          {data.metrics.length > 0 && (
            <div className="border-t px-4 py-3">
              <div className="mb-1.5 text-xs font-medium text-muted-foreground">Показатели вашей роли</div>
              <ul className="flex flex-col gap-1.5">
                {data.metrics.map((m) => (
                  <li key={m.key} className="flex items-start justify-between gap-3 text-xs">
                    <span className="min-w-0 break-words">{m.label} <span className="text-muted-foreground">· {m.auto ? "считается автоматически" : "подтверждает руководитель"}{m.countMonth ? ` · в этом месяце: ${m.countMonth}` : ""}</span></span>
                    <span className={cn("num shrink-0", m.enabled ? "font-medium" : "text-muted-foreground line-through")}>+{rub0(m.rewardKop)} {m.unit}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Section>

        <Section title="Начисления за месяц">
          {data.entries.length ? (
            <ul className="divide-y">
              {data.entries.map((e) => (
                <li key={e.id} className="flex items-start justify-between gap-3 px-4 py-2.5">
                  <div className="min-w-0">
                    <div className="break-words text-sm">{e.title}</div>
                    <div className="text-xs text-muted-foreground">{formatDate(e.date)} · {EARNING_KIND_LABELS[e.kind]}{e.status === "PENDING" ? " · ждёт подтверждения" : ""}{e.note ? ` · ${e.note}` : ""}</div>
                  </div>
                  <span className={cn("num shrink-0 text-sm font-medium", e.kind === "PENALTY" ? "text-destructive" : "text-olive")}>{e.kind === "PENALTY" ? "−" : "+"}{formatRub(e.amountKop)}</span>
                </li>
              ))}
            </ul>
          ) : <EmptyState title="Начислений пока нет" description="Бонусы за норму и цели появляются после закрытия смены." />}
        </Section>
      </div>
    </div>
  );
}
