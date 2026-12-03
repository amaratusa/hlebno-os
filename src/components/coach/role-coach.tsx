"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ArrowDownRight, ArrowUpRight, Clock, Loader2, LogIn, LogOut, Minus, Target, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Pill, Section } from "@/components/kit/page";
import { api, ApiError } from "@/lib/api-client";
import { formatRub } from "@/lib/money";
import { cn } from "@/lib/utils";

type Unit = "rub" | "pct" | "num" | "score";
interface Metric {
  key: string; label: string; unit: Unit; down: boolean; fact: number | null; n: number;
  norm: { value: number; source: "manual" | "tuned" | "start"; start: number; tuned: number | null; note: string };
  status: "good" | "near" | "below" | "nodata"; gap: number | null;
  trend: { prev: number | null; cur: number | null; dir: "up" | "down" | "flat" | null };
  peer: number | null; source: string; href: string;
}
interface Card {
  role: string; roleLabel: string; periodFrom: string; periodTo: string; shifts: number; metrics: Metric[];
  strengths: string[]; weaknesses: string[]; focus: { key: string; label: string; advice: string } | null; plan: string[];
  peer: { enabled: boolean; have: number; need: number; note: string }; startNorms: boolean;
}
interface Task { id: string; date: string; title: string; targetLabel: string; rewardKop: number; status: string; reason: string | null; progressLabel: string | null; doneNow: boolean; demo: boolean }
interface AttRow { date: string; startTime: string; endTime: string; status: string; checkInAt: string | null; checkOutAt: string | null; lateMin: number | null; demo: boolean }
interface Att { summary: { counted: number; onTime: number; late: number; absent: number; unmarked: number; avgLateMin: number | null }; recent: AttRow[] }
export interface CoachPayload { user: { id: string; name: string | null; roleLabel: string; position: string | null }; card: Card; tasks: Task[] | null; sellerGoalsHint: string | null; attendance: Att }

const fmt = (u: Unit, v: number | null) => v == null ? "—" : u === "rub" ? formatRub(Math.round(v * 100)) : u === "pct" ? `${(Math.round(v * 10) / 10).toLocaleString("ru-RU")}%` : (Math.round(v * 100) / 100).toLocaleString("ru-RU");
const dmy = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;
const hm = (iso: string | null) => iso ? new Date(iso).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" }) : "—";
const SRC = { manual: "заданная", tuned: "подстроенная", start: "стартовая" } as const;
const STATUS = { good: { t: "в норме", tone: "olive" as const }, near: { t: "почти", tone: "warning" as const }, below: { t: "ниже нормы", tone: "danger" as const }, nodata: { t: "мало данных", tone: "neutral" as const } };

function Trend({ m }: { m: Metric }) {
  if (!m.trend.dir) return <span className="text-muted-foreground">—</span>;
  const good = m.trend.dir === "flat" ? null : (m.trend.dir === "up") !== m.down;
  const Icon = m.trend.dir === "up" ? ArrowUpRight : m.trend.dir === "down" ? ArrowDownRight : Minus;
  return <span className={cn("inline-flex items-center gap-0.5 text-xs", good === null ? "text-muted-foreground" : good ? "text-olive" : "text-destructive")}><Icon className="size-3.5" />{fmt(m.unit, m.trend.prev)} → {fmt(m.unit, m.trend.cur)}</span>;
}

/** Карточка анализа по должности: показатели против норм, сильные/слабые стороны, фокус, задачи смены, приход. */
export function RoleCardView({ p, title }: { p: CoachPayload; title?: string }) {
  const c = p.card;
  return (
    <div className="space-y-4">
      <Section padded title={title ?? `Коуч: ${c.roleLabel}`} description={`${dmy(c.periodFrom)} — ${dmy(c.periodTo)} · смен в расчёте: ${c.shifts}`} actions={<Pill>расчёт системы</Pill>}>
        {c.startNorms && <p className="mb-3 rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground">Часть норм — стартовые ориентиры: своих данных пока мало. Нормы подстроятся по фактам смен или их задаст руководитель.</p>}
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-muted-foreground"><th className="py-1 pr-2 font-normal">Показатель</th><th className="py-1 pr-2 text-right font-normal">Факт</th><th className="py-1 pr-2 text-right font-normal">Норма</th><th className="hidden py-1 pr-2 font-normal sm:table-cell">Динамика 14 дн.</th>{c.peer.enabled && <th className="py-1 pr-2 text-right font-normal">Коллеги</th>}<th className="py-1 font-normal" /></tr></thead>
            <tbody className="divide-y">
              {c.metrics.map((m) => (
                <tr key={m.key}>
                  <td className="py-1.5 pr-2"><Link href={m.href} className="hover:underline" title={m.source}>{m.label}</Link>{m.down && <span className="ml-1 text-[11px] text-muted-foreground">(меньше — лучше)</span>}</td>
                  <td className="num py-1.5 pr-2 text-right font-medium">{fmt(m.unit, m.fact)}</td>
                  <td className="py-1.5 pr-2 text-right"><span className="num">{fmt(m.unit, m.norm.value)}</span><div className="text-[11px] text-muted-foreground" title={m.norm.note}>{SRC[m.norm.source]}</div></td>
                  <td className="hidden py-1.5 pr-2 sm:table-cell"><Trend m={m} /></td>
                  {c.peer.enabled && <td className="num py-1.5 pr-2 text-right text-muted-foreground">{fmt(m.unit, m.peer)}</td>}
                  <td className="py-1.5 text-right"><Pill tone={STATUS[m.status].tone}>{STATUS[m.status].t}</Pill></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[11px] text-muted-foreground">{c.peer.enabled ? "Коллеги — среднее по той же должности за период, без имён." : `Сравнение с коллегами: ${c.peer.note}`}</p>
        <div className="mt-3 grid gap-3 md:grid-cols-3">
          <div><div className="mb-1 text-xs font-medium text-muted-foreground">Сильные стороны</div>{c.strengths.length ? <ul className="list-disc space-y-0.5 pl-4 text-sm">{c.strengths.map((s) => <li key={s}>{s}</li>)}</ul> : <p className="text-sm text-muted-foreground">Пока не выделяются</p>}</div>
          <div><div className="mb-1 text-xs font-medium text-muted-foreground">Что подтянуть</div>{c.weaknesses.length ? <ul className="list-disc space-y-0.5 pl-4 text-sm">{c.weaknesses.map((s) => <li key={s}>{s}</li>)}</ul> : <p className="text-sm text-muted-foreground">Ниже нормы ничего нет</p>}</div>
          <div><div className="mb-1 text-xs font-medium text-muted-foreground">Фокус и план</div>{c.focus ? <p className="text-sm"><span className="font-medium">{c.focus.label}:</span> {c.focus.advice}</p> : <p className="text-sm text-muted-foreground">Держите текущий уровень</p>}{!!c.plan.length && <ol className="mt-1 list-decimal space-y-0.5 pl-4 text-xs text-muted-foreground">{c.plan.map((s) => <li key={s}>{s}</li>)}</ol>}</div>
        </div>
      </Section>

      {p.tasks && (
        <Section padded title="Задачи смены по должности" description="Шаг к норме по слабому показателю. Награда — из бюджета бонусов, начисляется после смены автоматически.">
          {p.tasks.length === 0 ? <p className="text-sm text-muted-foreground">Задачи появляются в день смены по графику.</p> : (
            <ul className="divide-y text-sm">
              {p.tasks.map((t) => (
                <li key={t.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
                  <div className="min-w-0"><div className="flex flex-wrap items-center gap-2 font-medium"><Target className="size-4 text-olive" />{t.title}{t.demo && <Pill tone="warning">демо</Pill>}</div><div className="text-xs text-muted-foreground">{dmy(t.date)} · цель {t.targetLabel}{t.progressLabel ? ` · ${t.progressLabel}` : ""}{t.reason ? ` · ${t.reason}` : ""}</div></div>
                  <div className="flex items-center gap-2"><span className="num text-xs">{t.rewardKop ? `+${formatRub(t.rewardKop)}` : ""}</span><Pill tone={t.status === "ACHIEVED" || t.doneNow ? "olive" : t.status === "MISSED" ? "danger" : "neutral"}>{t.status === "ACHIEVED" ? "выполнено" : t.status === "MISSED" ? "не выполнено" : t.doneNow ? "уже выполнено" : "в работе"}</Pill></div>
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}
      {p.sellerGoalsHint && <p className="text-xs text-muted-foreground">{p.sellerGoalsHint}</p>}
      <AttendanceHistory a={p.attendance} />
    </div>
  );
}

function AttendanceHistory({ a }: { a: Att }) {
  const s = a.summary;
  return (
    <Section padded title="Приход на смену" description={s.counted ? `Вовремя ${s.onTime} из ${s.counted}${s.late ? ` · опозданий ${s.late}, в среднем ${s.avgLateMin} мин` : ""}${s.absent ? ` · пропусков ${s.absent}` : ""}${s.unmarked ? ` · без отметки ${s.unmarked}` : ""}` : "Отметок прихода пока нет"}>
      {a.recent.length === 0 ? <p className="text-sm text-muted-foreground">Смен в графике за период нет.</p> : (
        <ul className="grid gap-1.5 text-sm sm:grid-cols-2">
          {a.recent.map((r, i) => (
            <li key={i} className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5">
              <span>{dmy(r.date)} · {r.startTime}–{r.endTime}</span>
              <span className="flex items-center gap-1.5 text-xs">
                {r.status === "ABSENT" ? <Pill tone="danger">пропуск</Pill> : r.checkInAt ? <><span className="num">{hm(r.checkInAt)}</span>{r.lateMin && r.lateMin > 5 ? <Pill tone="warning">+{r.lateMin} мин</Pill> : <Pill tone="olive">вовремя</Pill>}</> : <Pill>нет отметки</Pill>}
                {r.demo && <Pill tone="warning">демо</Pill>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

/** Отметка прихода и ухода на свою смену. */
export function AttendanceWidget() {
  const [d, setD] = useState<{ hasEmployee: boolean; shift: { startTime: string; endTime: string; checkInAt: string | null; checkOutAt: string | null; lateMin: number | null; late: boolean } | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api<typeof d>("GET", "/attendance/today").then(setD).catch(() => setD(null)), []);
  useEffect(() => { load(); }, [load]);
  if (!d || !d.hasEmployee) return null;
  async function act(path: "/attendance/check-in" | "/attendance/check-out") {
    setBusy(true);
    try { await api("POST", path, {}); toast.success(path.endsWith("in") ? "Приход отмечен" : "Уход отмечен"); await load(); }
    catch (e) { toast.error(e instanceof ApiError ? e.message : "Ошибка"); } finally { setBusy(false); }
  }
  const s = d.shift;
  return (
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3">
      <div className="flex items-center gap-2 text-sm">
        <Clock className="size-4 text-muted-foreground" />
        {!s ? <span className="text-muted-foreground">Сегодня смены в графике нет</span> : (
          <span>Смена сегодня {s.startTime}–{s.endTime}{s.checkInAt ? <> · приход <b className="num">{hm(s.checkInAt)}</b>{s.late ? <Pill className="ml-1" tone="warning">опоздание {s.lateMin} мин</Pill> : <Pill className="ml-1" tone="olive">вовремя</Pill>}</> : ""}{s.checkOutAt ? <> · уход <b className="num">{hm(s.checkOutAt)}</b></> : ""}</span>
        )}
      </div>
      {s && !s.checkOutAt && (
        s.checkInAt
          ? <Button size="sm" variant="outline" disabled={busy} onClick={() => act("/attendance/check-out")}>{busy ? <Loader2 className="animate-spin" /> : <LogOut />} Отметить уход</Button>
          : <Button size="sm" disabled={busy} onClick={() => act("/attendance/check-in")}>{busy ? <Loader2 className="animate-spin" /> : <LogIn />} Я на смене</Button>
      )}
    </section>
  );
}

/** Своя карточка — для «Мой заработок». */
export function MyRoleCoach() {
  const [p, setP] = useState<(CoachPayload & { supported: true }) | { supported: false; roles: string[] } | null>(null);
  useEffect(() => { api<typeof p>("GET", "/coach/me").then(setP).catch(() => setP(null)); }, []);
  if (!p) return null;
  if (!p.supported) return null;
  return <RoleCardView p={p} title={`Коуч по должности: ${p.card.roleLabel}`} />;
}

interface TeamPerson { id: string; name: string; position: string | null; shifts: number; below: number; good: number; focus: string | null; weakness: string | null; strength: string | null; attendance: Att["summary"]; tasksToday: number }
interface TeamRole { role: string; label: string; shifts: number; peerMin: number; people: TeamPerson[] }

/** Команда по должностям с именами — только в «Мотивации» руководителя. */
export function TeamCoachSection() {
  const [t, setT] = useState<{ roles: TeamRole[]; outletScoped: boolean } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<{ id: string; name: string } | null>(null);
  const [card, setCard] = useState<CoachPayload | null>(null);
  useEffect(() => { api<typeof t>("GET", "/coach/team").then(setT).catch((e) => setErr(e instanceof ApiError ? e.message : "Ошибка")); }, []);
  function openCard(p: { id: string; name: string }) {
    setCard(null);
    setOpen(p);
    api<CoachPayload>("GET", `/coach/users/${p.id}`).then(setCard).catch((e) => { toast.error(e instanceof ApiError ? e.message : "Ошибка"); setOpen(null); });
  }
  return (
    <Section className="mt-4" padded title="Коуч по должностям" description={`Продавцы-бариста, пекари и управляющие: показатели против норм за 28 дней и приход на смену${t?.outletScoped ? " · только ваша точка" : ""}. Имена видны только здесь.`}>
      {err ? <p className="text-sm text-muted-foreground">{err}</p> : !t ? <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Считаем…</div> : (
        <div className="grid gap-3 lg:grid-cols-3">
          {t.roles.map((r) => (
            <div key={r.role} className="rounded-lg border p-3">
              <div className="flex items-center justify-between gap-2"><div className="font-medium">{r.label}</div><span className="text-xs text-muted-foreground">{r.shifts} смен{r.shifts < r.peerMin ? ` · накапливаем базу (${r.shifts}/${r.peerMin})` : ""}</span></div>
              {r.people.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">Нет сотрудников этой должности</p> : (
                <ul className="mt-2 space-y-1.5">
                  {r.people.map((p) => (
                    <li key={p.id}>
                      <button type="button" onClick={() => openCard({ id: p.id, name: p.name })} className="w-full rounded-md border px-2.5 py-2 text-left hover:bg-muted/50">
                        <div className="flex items-center justify-between gap-2 text-sm"><span className="flex items-center gap-1.5 font-medium"><UserRound className="size-3.5 text-muted-foreground" />{p.name}</span>{p.below ? <Pill tone="danger">ниже нормы: {p.below}</Pill> : <Pill tone="olive">в норме</Pill>}</div>
                        <div className="mt-0.5 text-xs text-muted-foreground">{p.shifts} смен · вовремя {p.attendance.counted ? `${p.attendance.onTime}/${p.attendance.counted}` : "—"}{p.tasksToday ? ` · задач сегодня ${p.tasksToday}` : ""}</div>
                        {p.focus && <div className="mt-0.5 text-xs">Фокус: {p.focus}</div>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}
      <Dialog open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader><DialogTitle>{open?.name}</DialogTitle><DialogDescription>{card ? `${card.card.roleLabel}${card.user.position ? ` · ${card.user.position}` : ""}` : "Загружаем карточку…"}</DialogDescription></DialogHeader>
          {card ? <RoleCardView p={card} title="Карточка анализа" /> : <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" />}
        </DialogContent>
      </Dialog>
    </Section>
  );
}

interface NormRow { key: string; label: string; unit: Unit; down: boolean; start: number; tuned: number | null; manual: number | null; value: number; source: "manual" | "tuned" | "start"; note: string }
interface Norms { roles: { role: string; label: string; shifts: number; metrics: NormRow[] }[]; autoTune: boolean; peerMinShifts: number; tuneMinShifts: number; roleTasksEnabled: boolean; canEdit: boolean }

/** Нормы по должностям: стартовые → подстроенные по фактам → заданные руководителем. */
export function RoleNormsSection() {
  const [n, setN] = useState<Norms | null>(null);
  const [edit, setEdit] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<Norms>("GET", "/coach/norms").then(setN).catch(() => setN(null)); }, []);
  if (!n) return null;
  async function save(patch: Partial<{ norms: Record<string, number | null>; autoTune: boolean; peerMinShifts: number; roleTasksEnabled: boolean }>) {
    setBusy(true);
    try { setN(await api<Norms>("PATCH", "/coach/norms", patch)); setEdit({}); toast.success("Нормы сохранены"); }
    catch (e) { toast.error(e instanceof ApiError ? e.message : "Ошибка"); } finally { setBusy(false); }
  }
  const changed = Object.entries(edit).filter(([, v]) => v.trim() !== "");
  return (
    <Section className="mt-4" padded title="Нормы по должностям" description={`Стартовые нормы — ориентир, пока нет своей истории. С ${n.tuneMinShifts} смен должности нормы подстраиваются по фактам, с ${n.peerMinShifts} смен включается сравнение с коллегами.`}
      actions={n.canEdit ? <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={busy} onClick={() => save({ autoTune: !n.autoTune })}>{n.autoTune ? "Подстройка: вкл" : "Подстройка: выкл"}</Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => save({ roleTasksEnabled: !n.roleTasksEnabled })}>{n.roleTasksEnabled ? "Задачи смены: вкл" : "Задачи смены: выкл"}</Button>
      </div> : <Pill>меняет руководство компании</Pill>}>
      <div className="grid gap-3 lg:grid-cols-3">
        {n.roles.map((r) => (
          <div key={r.role} className="rounded-lg border p-3">
            <div className="mb-1 flex items-center justify-between"><span className="font-medium">{r.label}</span><span className="text-xs text-muted-foreground">{r.shifts} смен</span></div>
            <ul className="divide-y text-sm">
              {r.metrics.map((m) => (
                <li key={m.key} className="flex items-center justify-between gap-2 py-1.5">
                  <div className="min-w-0"><div className="truncate">{m.label}</div><div className="text-[11px] text-muted-foreground" title={m.note}>{SRC[m.source]}{m.source !== "start" ? ` · старт ${fmt(m.unit, m.start)}` : ""}{m.tuned != null && m.source !== "tuned" ? ` · по фактам ${fmt(m.unit, m.tuned)}` : ""}</div></div>
                  {n.canEdit ? (
                    <div className="flex items-center gap-1">
                      <Input className="h-8 w-20 text-right" inputMode="decimal" placeholder={String(Math.round(m.value * 100) / 100)} value={edit[m.key] ?? ""} onChange={(e) => setEdit((s) => ({ ...s, [m.key]: e.target.value }))} aria-label={m.label} />
                      {m.manual != null && <Button size="sm" variant="ghost" className="h-8 px-2 text-xs" disabled={busy} onClick={() => save({ norms: { [m.key]: null } })}>сброс</Button>}
                    </div>
                  ) : <span className="num">{fmt(m.unit, m.value)}</span>}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      {n.canEdit && changed.length > 0 && (
        <div className="mt-3 flex justify-end"><Button disabled={busy} onClick={() => save({ norms: Object.fromEntries(changed.map(([k, v]) => [k, Number(v.replace(",", "."))])) })}>{busy && <Loader2 className="animate-spin" />} Сохранить нормы ({changed.length})</Button></div>
      )}
    </Section>
  );
}
