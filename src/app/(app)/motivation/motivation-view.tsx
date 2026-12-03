"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Check, FileSpreadsheet, RefreshCw, Settings2, Sparkles, Trash2, Trophy, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DataTable } from "@/components/kit/data-table";
import { EmptyState, Metric, PageHeader, Pill, Progress, Section } from "@/components/kit/page";
import { useConfirm } from "@/components/kit/confirm";
import { RatingsSection } from "@/components/earnings/ratings-section";
import { EARNING_KIND_LABELS, GOAL_STATUS_LABELS, rub0 } from "@/components/earnings/parts";
import { api, ApiError } from "@/lib/api-client";
import { addMonths, formatDate, formatMonth, todayMsk } from "@/lib/dates";
import { formatRub, parseRubles } from "@/lib/money";
import { ROLE_LABELS } from "@/lib/labels";
import { cn } from "@/lib/utils";
import type { teamEarnings } from "@/server/services/earnings";
import { RoleNormsSection, TeamCoachSection } from "@/components/coach/role-coach";

type Data = Awaited<ReturnType<typeof teamEarnings>>;
type RowT = Data["rows"][number];
type Goal = Data["goals"][number];

const rubIn = (kop: number | null | undefined) => (kop == null ? "" : String(kop / 100).replace(".", ","));
const err = (e: unknown) => toast.error(e instanceof ApiError ? e.message : "Ошибка");

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return <div className="flex min-w-0 flex-col gap-1.5"><Label className="text-xs">{label}</Label>{children}{hint && <span className="text-[11px] text-muted-foreground">{hint}</span>}</div>;
}
function Toggle({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <label className="flex items-start justify-between gap-3 rounded-lg border px-3 py-2">
      <span className="min-w-0"><span className="block text-sm">{label}</span>{hint && <span className="block text-[11px] text-muted-foreground">{hint}</span>}</span>
      <Switch checked={checked} onCheckedChange={onChange} />
    </label>
  );
}

export function MotivationView({ data, canPayroll, me }: { data: Data; canPayroll: boolean; me: string }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [profileOf, setProfileOf] = useState<RowT | null>(null);
  const [adjustOf, setAdjustOf] = useState<RowT | null>(null);
  const [goalEdit, setGoalEdit] = useState<Goal | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [payrollOpen, setPayrollOpen] = useState(false);
  const refresh = () => router.refresh();
  const current = data.month === data.today.slice(0, 7);
  const months = Array.from({ length: 6 }, (_, i) => addMonths(`${data.today.slice(0, 7)}-01`, -i).slice(0, 7));
  const b = data.budget;

  async function goalStatus(g: Goal, status: "ACTIVE" | "DISABLED") {
    try { await api("PATCH", `/earnings/goals/${g.id}`, { status }); toast.success(status === "ACTIVE" ? "Цель активна" : "Цель отключена"); refresh(); } catch (e) { err(e); }
  }
  async function regenerate(r: RowT) {
    if (!(await confirm({ title: `Пересчитать цели: ${r.name}?`, description: "Текущие цели на сегодня будут отключены, коуч предложит новые по истории смен." }))) return;
    try { await api("POST", `/earnings/users/${r.userId}/goals/regenerate`); toast.success("Цели пересчитаны"); refresh(); } catch (e) { err(e); }
  }
  async function decide(id: string, approve: boolean) {
    try { const r = await api<{ amountKop: number; capped: boolean }>("POST", `/earnings/tasks/${id}/decide`, { approve }); toast.success(approve ? `Начислено +${rub0(r.amountKop)}${r.capped ? " (урезано лимитом)" : ""}` : "Награда отклонена"); refresh(); } catch (e) { err(e); }
  }
  async function deleteAdj(id: string) {
    if (!(await confirm({ title: "Удалить запись?", destructive: true }))) return;
    try { await api("DELETE", `/earnings/adjustments/${id}`); toast.success("Удалено"); refresh(); } catch (e) { err(e); }
  }

  return (
    <div className="mx-auto w-full max-w-6xl">
      <PageHeader
        title="Мотивация команды"
        eyebrow={formatMonth(data.month)}
        description="Заработок сотрудников, личные нормы кассиров, цели персонального коуча и бюджет бонусов. Бонусы — фиксированные суммы, не процент от выручки."
        actions={
          <>
            {data.demo && <Pill tone="warning">Демо-данные</Pill>}
            <Select value={data.month} onValueChange={(m) => router.push(`/motivation?month=${m}`)}>
              <SelectTrigger className="h-8 w-[130px]" aria-label="Месяц"><SelectValue /></SelectTrigger>
              <SelectContent>{months.map((m) => <SelectItem key={m} value={m}>{formatMonth(m)}</SelectItem>)}</SelectContent>
            </Select>
            <Button variant="outline" onClick={() => setSettingsOpen(true)}><Settings2 data-icon="inline-start" />Правила</Button>
            <Button onClick={() => setPayrollOpen(true)}><FileSpreadsheet data-icon="inline-start" />Расчётный лист</Button>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Metric label="Бюджет бонусов на месяц" value={rub0(b.budgetKop)} hint={`Осталось ${rub0(b.leftKop)}`} />
        <Metric label="Потрачено на бонусы" value={rub0(b.usedKop)} tone={b.usedKop > b.budgetKop * 0.9 ? "warning" : "olive"} hint={`Норма ${rub0(b.byKind.NORM + b.byKind.NORM_TIER)} · цели ${rub0(b.byKind.GOAL)}`} />
        <Metric label="Выручка кассиров" value={rub0(b.revenueKop)} hint="по чекам каждого кассира" />
        <Metric label="Бонусы от выручки" value={b.bonusShareBp === null ? "—" : `${(b.bonusShareBp / 100).toFixed(2).replace(".", ",")}%`} hint={`Задачи ${rub0(b.byKind.TASK)} · показатели ${rub0(b.byKind.METRIC)}`} />
      </div>
      <div className="mt-2"><Progress value={b.budgetKop ? Math.round((b.usedKop / b.budgetKop) * 100) : 0} tone={b.usedKop >= b.budgetKop ? "danger" : b.usedKop > b.budgetKop * 0.9 ? "warning" : "olive"} /></div>

      <Section className="mt-4" title="Сотрудники" description="Собственники в расчёт не входят. Нажмите на строку, чтобы изменить условия оплаты и норму.">
        <DataTable<RowT & { id: string }>
          rows={data.rows.map((r) => ({ ...r, id: r.userId }))}
          onRowClick={(r) => setProfileOf(r)}
          empty={<EmptyState icon={<Trophy />} title="Сотрудников нет" />}
          actions={[
            { label: "Условия оплаты и норма", onSelect: (r) => setProfileOf(r) },
            { label: "Штраф или корректировка", onSelect: (r) => setAdjustOf(r) },
            { label: "Пересчитать цели на сегодня", onSelect: (r) => regenerate(r), hidden: (r) => !r.cashier || !current },
          ]}
          columns={[
            { key: "n", header: "Сотрудник", sort: (r) => r.name, cell: (r) => <div className="min-w-0"><div className="truncate font-medium">{r.name}</div><div className="truncate text-xs text-muted-foreground">{ROLE_LABELS[r.role as keyof typeof ROLE_LABELS]} · {r.pay.payMode === "SHIFT" ? `${rub0(r.pay.baseKop)}/смена` : `оклад ${rub0(r.pay.baseKop)}`}{!r.pay.active ? " · выключен" : ""}</div></div> },
            { key: "s", header: "Смен", align: "right", hideSm: true, sort: (r) => r.shiftsWorked, cell: (r) => <span className="num">{r.shiftsWorked}</span> },
            { key: "e", header: "Начислено", align: "right", sort: (r) => r.earnedKop, cell: (r) => <span className="num font-medium">{rub0(r.earnedKop)}</span> },
            { key: "b", header: "Бонусы", align: "right", sort: (r) => r.bonusesKop, cell: (r) => <span className={cn("num", r.bonusesKop > 0 ? "text-olive" : r.bonusesKop < 0 ? "text-destructive" : "text-muted-foreground")}>{r.bonusesKop > 0 ? "+" : ""}{rub0(r.bonusesKop)}</span> },
            { key: "f", header: "Прогноз", align: "right", hideSm: true, sort: (r) => r.forecastKop, cell: (r) => <span className="num text-muted-foreground">~{rub0(r.forecastKop)}</span> },
            { key: "nr", header: "Норма сегодня", align: "right", hideSm: true, cell: (r) => r.norm ? <div className="flex flex-col items-end"><span className="num">{rub0(r.norm.normKop)}</span><span className="text-[11px] text-muted-foreground">{r.norm.overridden ? "вручную" : r.norm.coldStart ? `общие правила · ${r.historyShifts} смен` : `история · ${r.historyShifts} смен`}</span></div> : <span className="text-muted-foreground">—</span> },
          ]}
        />
      </Section>

      <TeamCoachSection />
      <RoleNormsSection />
      <ExpirySection data={data} />
      <WeakTeamSection data={data} />
      <RatingsSection className="mt-4" />

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Section title="Цели коуча на сегодня" description={data.settings.autoActivateGoals ? "Цели сразу активны — отключите или поправьте лишнее." : "Цели ждут вашего одобрения."}>
          {data.goals.length ? (
            <ul className="divide-y">
              {data.goals.map((g) => (
                <li key={g.id} className="px-4 py-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs text-muted-foreground">{g.userName}</div>
                      <div className={cn("break-words text-sm", g.status === "DISABLED" && "text-muted-foreground line-through")}>{g.title}</div>
                      {g.reason && <div className="break-words text-[11px] text-muted-foreground">{g.reason}</div>}
                      {g.progress && g.status !== "DISABLED" && <div className="mt-1 text-[11px] text-muted-foreground">Сейчас: {g.progress.label}</div>}
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <span className="num text-sm font-medium">+{rub0(g.rewardKop)}</span>
                      <Pill tone={g.status === "ACTIVE" ? "olive" : g.status === "PROPOSED" ? "warning" : "neutral"}>{GOAL_STATUS_LABELS[g.status]}</Pill>
                    </div>
                  </div>
                  {(g.status === "ACTIVE" || g.status === "PROPOSED" || g.status === "DISABLED") && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {g.status !== "ACTIVE" && <Button size="xs" variant="secondary" onClick={() => goalStatus(g, "ACTIVE")}><Check data-icon="inline-start" />{g.status === "PROPOSED" ? "Одобрить" : "Включить"}</Button>}
                      {g.status !== "DISABLED" && <Button size="xs" variant="ghost" onClick={() => goalStatus(g, "DISABLED")}><X data-icon="inline-start" />Отключить</Button>}
                      {g.status !== "DISABLED" && <Button size="xs" variant="ghost" onClick={() => setGoalEdit(g)}>Изменить</Button>}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          ) : <EmptyState icon={<Sparkles />} title="Целей на сегодня пока нет" description="Коуч ставит цели, когда кассир открывает кассу или «Мой заработок»." />}
        </Section>

        <div className="flex min-w-0 flex-col gap-4">
          <Section title="Награды за задачи — на подтверждение" description="Сотрудник отметил задачу «Готово». После подтверждения сумма попадёт в его заработок.">
            {data.pendingTasks.length ? (
              <ul className="divide-y">
                {data.pendingTasks.map((t) => (
                  <li key={t.id} className="flex flex-wrap items-start justify-between gap-2 px-4 py-3">
                    <div className="min-w-0">
                      <div className="break-words text-sm">{t.title}</div>
                      <div className="text-xs text-muted-foreground">{t.assignee?.name ?? "—"}{t.completedAt ? ` · выполнено ${formatDate(t.completedAt.slice(0, 10))}` : ""}{t.metricKey ? ` · показатель роли` : ""}</div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="num mr-1 text-sm font-medium">{t.rewardKop != null ? `+${rub0(t.rewardKop)}` : "по показателю"}</span>
                      <Button size="xs" onClick={() => decide(t.id, true)} disabled={t.assignee?.id === me}><Check data-icon="inline-start" />Подтвердить</Button>
                      <Button size="xs" variant="ghost" onClick={() => decide(t.id, false)} disabled={t.assignee?.id === me}>Отклонить</Button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : <div className="px-4 py-4 text-xs text-muted-foreground">Нет задач, ожидающих подтверждения. Награду задаче можно назначить в разделе «Задачи» (поле «Награда»).</div>}
          </Section>

          <Section title="Штрафы и корректировки" description={formatMonth(data.month)}>
            {data.adjustments.length ? (
              <ul className="divide-y">
                {data.adjustments.map((a) => (
                  <li key={a.id} className="flex items-start justify-between gap-2 px-4 py-2.5">
                    <div className="min-w-0"><div className="break-words text-sm">{a.title}</div><div className="text-xs text-muted-foreground">{a.userName} · {formatDate(a.date)} · {EARNING_KIND_LABELS[a.kind]}</div></div>
                    <div className="flex items-center gap-1">
                      <span className={cn("num text-sm font-medium", a.kind === "PENALTY" ? "text-destructive" : "text-olive")}>{a.kind === "PENALTY" ? "−" : "+"}{formatRub(a.amountKop)}</span>
                      {data.payroll?.status !== "APPROVED" && <Button size="icon-xs" variant="ghost" aria-label="Удалить" onClick={() => deleteAdj(a.id)}><Trash2 /></Button>}
                    </div>
                  </li>
                ))}
              </ul>
            ) : <div className="px-4 py-4 text-xs text-muted-foreground">Штрафов и корректировок нет. Добавить — в меню строки сотрудника.</div>}
          </Section>
        </div>
      </div>

      {profileOf && <ProfileDialog row={profileOf} outlets={data.outlets} onClose={() => setProfileOf(null)} onSaved={refresh} />}
      {adjustOf && <AdjustDialog row={adjustOf} onClose={() => setAdjustOf(null)} onSaved={refresh} />}
      {goalEdit && <GoalDialog goal={goalEdit} onClose={() => setGoalEdit(null)} onSaved={refresh} />}
      {settingsOpen && <SettingsDialog data={data} onClose={() => setSettingsOpen(false)} onSaved={refresh} />}
      {payrollOpen && <PayrollDialog month={data.month} canApprove={canPayroll} onClose={() => setPayrollOpen(false)} onSaved={refresh} />}
    </div>
  );
}

function ProfileDialog({ row, outlets, onClose, onSaved }: { row: RowT; outlets: { id: string; name: string }[]; onClose: () => void; onSaved: () => void }) {
  const p = row.pay;
  const [payMode, setPayMode] = useState(p.payMode);
  const [base, setBase] = useState(rubIn(p.baseKop));
  const [planned, setPlanned] = useState(p.plannedShifts == null ? "" : String(p.plannedShifts));
  const [outletId, setOutletId] = useState(p.outletId ?? "");
  const [normEnabled, setNormEnabled] = useState(p.normEnabled);
  const [normBonus, setNormBonus] = useState(rubIn(p.normBonusKop));
  const [tierPct, setTierPct] = useState(String(p.tierPctBp / 100));
  const [tierBonus, setTierBonus] = useState(rubIn(p.tierBonusKop));
  const [override, setOverride] = useState(rubIn(p.normOverrideKop));
  const [coach, setCoach] = useState(p.coachEnabled);
  const [active, setActive] = useState(p.active);
  const [busy, setBusy] = useState(false);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const baseKop = parseRubles(base || "0"), nb = parseRubles(normBonus || "0"), tb = parseRubles(tierBonus || "0");
    const ov = override.trim() ? parseRubles(override) : null;
    if (baseKop === null || nb === null || tb === null || (override.trim() && !ov)) return toast.error("Проверьте суммы");
    setBusy(true);
    try {
      await api("PATCH", `/earnings/profiles/${row.userId}`, { payMode, baseKop, plannedShifts: planned ? Number(planned) : null, outletId: outletId || null, normEnabled, normBonusKop: nb, tierPctBp: Math.round(Number(tierPct.replace(",", ".")) * 100) || 0, tierBonusKop: tb, normOverrideKop: ov, coachEnabled: coach, active });
      toast.success("Условия сохранены"); onSaved(); onClose();
    } catch (e2) { err(e2); } finally { setBusy(false); }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle>{row.name}</DialogTitle><DialogDescription>Условия оплаты, личная норма и бонусы. Бонусы — фиксированные суммы.</DialogDescription></DialogHeader>
        <form onSubmit={save} className="grid gap-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Оплата">
              <Select value={payMode} onValueChange={(v) => setPayMode(v as typeof payMode)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="SHIFT">За смену</SelectItem><SelectItem value="MONTHLY">Оклад в месяц</SelectItem></SelectContent></Select>
            </Field>
            <Field label={payMode === "SHIFT" ? "Ставка за смену, ₽" : "Оклад, ₽"}><Input inputMode="decimal" value={base} onChange={(e) => setBase(e.target.value)} /></Field>
            <Field label="Смен в месяц по плану" hint="для прогноза"><Input inputMode="numeric" value={planned} onChange={(e) => setPlanned(e.target.value.replace(/\D/g, ""))} placeholder="по темпу" /></Field>
            <Field label="Точка">
              <Select value={outletId || "_"} onValueChange={(v) => setOutletId(v === "_" ? "" : v)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="_">По сменам</SelectItem>{outlets.map((o) => <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>)}</SelectContent></Select>
            </Field>
          </div>
          {row.cashier && (
            <>
              <Toggle label="Бонус за личную норму" checked={normEnabled} onChange={setNormEnabled} hint={row.norm ? `Сегодня норма ${rub0(row.norm.normKop)} — ${row.norm.explain}` : undefined} />
              <div className="grid grid-cols-2 gap-3">
                <Field label="За норму, ₽"><Input inputMode="decimal" value={normBonus} onChange={(e) => setNormBonus(e.target.value)} disabled={!normEnabled} /></Field>
                <Field label="Норма вручную, ₽" hint="пусто — считает коуч"><Input inputMode="decimal" value={override} onChange={(e) => setOverride(e.target.value)} placeholder="авто" /></Field>
                <Field label="Перевыполнение, %"><Input inputMode="decimal" value={tierPct} onChange={(e) => setTierPct(e.target.value)} disabled={!normEnabled} /></Field>
                <Field label="За перевыполнение, ₽"><Input inputMode="decimal" value={tierBonus} onChange={(e) => setTierBonus(e.target.value)} disabled={!normEnabled} /></Field>
              </div>
              <Toggle label="Персональный коуч" checked={coach} onChange={setCoach} hint="Цели на смену и разборы" />
            </>
          )}
          <Toggle label="Участвует в мотивации" checked={active} onChange={setActive} hint="Выключите для стажёров или уволенных" />
          <DialogFooter><Button type="button" variant="ghost" onClick={onClose}>Отмена</Button><Button type="submit" disabled={busy}>Сохранить</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AdjustDialog({ row, onClose, onSaved }: { row: RowT; onClose: () => void; onSaved: () => void }) {
  const [kind, setKind] = useState<"PENALTY" | "ADJUST">("ADJUST");
  const [amount, setAmount] = useState("");
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(todayMsk());
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const kop = parseRubles(amount);
    if (!kop || kop <= 0) return toast.error("Введите сумму");
    try { await api("POST", `/earnings/users/${row.userId}/adjustments`, { kind, amountKop: kop, title, date }); toast.success("Добавлено"); onSaved(); onClose(); } catch (e2) { err(e2); }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{row.name}</DialogTitle><DialogDescription>Штраф уменьшает, корректировка увеличивает заработок за месяц.</DialogDescription></DialogHeader>
        <form onSubmit={save} className="grid gap-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Тип"><Select value={kind} onValueChange={(v) => setKind(v as typeof kind)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="ADJUST">Корректировка (+)</SelectItem><SelectItem value="PENALTY">Штраф (−)</SelectItem></SelectContent></Select></Field>
            <Field label="Сумма, ₽"><Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required /></Field>
          </div>
          <Field label="Причина"><Input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={200} placeholder={kind === "PENALTY" ? "Опоздание на смену" : "Подменил коллегу"} /></Field>
          <Field label="Дата"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <DialogFooter><Button type="button" variant="ghost" onClick={onClose}>Отмена</Button><Button type="submit">Добавить</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function GoalDialog({ goal, onClose, onSaved }: { goal: Goal; onClose: () => void; onSaved: () => void }) {
  const params = goal.params as { target: number };
  const money = goal.kind === "AVG_CHECK" || goal.kind === "CATEGORY_REVENUE";
  const [title, setTitle] = useState(goal.title);
  const [target, setTarget] = useState(money ? rubIn(params.target) : String(params.target));
  const [reward, setReward] = useState(rubIn(goal.rewardKop));
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const t = money ? parseRubles(target) : Number(target);
    const r = parseRubles(reward);
    if (!t || t <= 0 || r === null) return toast.error("Проверьте значения");
    try { await api("PATCH", `/earnings/goals/${goal.id}`, { title, target: t, rewardKop: r }); toast.success("Цель изменена"); onSaved(); onClose(); } catch (e2) { err(e2); }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Цель: {goal.userName}</DialogTitle><DialogDescription>Награда приводится к границам из правил мотивации.</DialogDescription></DialogHeader>
        <form onSubmit={save} className="grid gap-3">
          <Field label="Формулировка"><Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={money ? "Цель, ₽" : goal.kind === "RECEIPTS" ? "Цель, чеков" : "Цель, шт"}><Input inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} /></Field>
            <Field label="Награда, ₽"><Input inputMode="decimal" value={reward} onChange={(e) => setReward(e.target.value)} /></Field>
          </div>
          <DialogFooter><Button type="button" variant="ghost" onClick={onClose}>Отмена</Button><Button type="submit">Сохранить</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type Expiry = Data["expiry"];

/** «Спасено от списания» и что истекает сейчас: цели по срокам годности, уценка, итоги за месяц. */
function ExpirySection({ data }: { data: Data }) {
  const x: Expiry = data.expiry;
  const sv = x.saved;
  const items = x.outlets.flatMap((o) => o.items.map((i) => ({ ...i, outlet: o.outlet })));
  const markdown = x.outlets.flatMap((o) => o.markdown.map((m) => ({ ...m, outlet: o.outlet })));
  if (!data.settings.goalsExpiry && !sv.goals && !items.length) return null;
  return (
    <Section className="mt-4" title="Спасено от списания" description={`Цели коуча «продайте до срока» · ${formatMonth(data.month)}. Бонус за штуку платится из того, что иначе ушло бы в списание.`} padded>
      <div data-testid="expiry-report">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="rounded-lg bg-muted/50 px-3 py-2"><div className="text-xs text-muted-foreground">Продано до срока</div><div className="num text-lg font-semibold">{sv.units} шт</div><div className="text-[11px] text-muted-foreground">целей: {sv.goals}, выполнено: {sv.achieved}</div></div>
          <div className="rounded-lg bg-muted/50 px-3 py-2"><div className="text-xs text-muted-foreground">Спасено, себестоимость</div><div className="num text-lg font-semibold">{rub0(sv.costKop)}</div></div>
          <div className="rounded-lg bg-muted/50 px-3 py-2"><div className="text-xs text-muted-foreground">Бонусов выплачено</div><div className="num text-lg font-semibold">{rub0(sv.bonusesKop)}</div><div className="text-[11px] text-muted-foreground">{sv.pendingKop ? `ещё ${rub0(sv.pendingKop)} за сегодня` : "за сегодня ничего не ждёт"}</div></div>
          <div className="rounded-lg bg-olive-soft px-3 py-2"><div className="text-xs text-accent-foreground">Итого в плюсе</div><div className="num text-lg font-semibold">{rub0(sv.netKop)}</div><div className="text-[11px] text-muted-foreground">{sv.pendingKop ? `после бонусов за сегодня ${rub0(sv.netAfterPendingKop)}` : "спасено минус бонусы"}</div></div>
        </div>
        {items.length > 0 && (
          <div className="mt-4">
            <div className="mb-1.5 text-xs font-medium text-muted-foreground">Истекает сейчас</div>
            <ul className="divide-y rounded-lg border">
              {items.map((i) => (
                <li key={`${i.outlet}${i.itemId}`} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 px-3 py-2" data-testid="expiry-item">
                  <div className="min-w-0"><div className="break-words text-sm font-medium">{i.product}</div><div className="text-xs text-muted-foreground">{i.outlet} · на складе {i.onHand} {i.unit} · не успеет разойтись ~{Math.ceil(i.riskUnits)} {i.unit}</div></div>
                  <div className="shrink-0 text-right text-xs"><Pill tone={i.daysLeft <= 1 ? "danger" : "warning"}>до {i.untilLabel}</Pill><div className="mt-1 text-muted-foreground">выдано {i.assignedUnits} шт, продано {i.soldUnits} · +{rub0(i.unitBonusKop)}/шт</div></div>
                </li>
              ))}
            </ul>
          </div>
        )}
        {markdown.length > 0 && (
          <div className="mt-4">
            <div className="mb-1.5 text-xs font-medium text-muted-foreground">Предлагаем уценить</div>
            <ul className="flex flex-col gap-1.5" data-testid="expiry-markdown">
              {markdown.map((m) => (
                <li key={`${m.outlet}${m.itemId}`} className="rounded-lg border border-dashed px-3 py-2 text-xs"><span className="font-medium">{m.product}</span> — {m.units} {m.unit}, срок до {m.untilLabel}: скидка {m.discountPct}%{m.newPriceKop != null ? `, ${formatRub(m.newPriceKop)} вместо ${formatRub(m.priceKop ?? 0)}` : ""}. Вернём ~{rub0(m.recoverKop)} вместо списания на {rub0(m.lossKop)}.</li>
              ))}
            </ul>
          </div>
        )}
        {x.byItem.length > 0 && (
          <div className="mt-4">
            <div className="mb-1.5 text-xs font-medium text-muted-foreground">По товарам за месяц</div>
            <ul className="flex flex-col gap-1">{x.byItem.map((b) => <li key={b.product} className="flex items-baseline justify-between gap-3 text-xs"><span className="min-w-0 break-words">{b.product} · {b.units} шт</span><span className="num shrink-0 text-muted-foreground">спасено {rub0(b.costKop)} · бонусы {rub0(b.bonusesKop)}</span></li>)}</ul>
          </div>
        )}
        {!items.length && !sv.goals && <p className="text-sm text-muted-foreground">Сейчас на точках нет партий, которые не успеют разойтись до срока. Срок годности указывается при приходе товара в «Склад → Движения».</p>}
      </div>
    </Section>
  );
}

/** Слабые места команды: показатель в работе у каждого кассира, значения коллег с именами (кассирам имена не видны). */
function WeakTeamSection({ data }: { data: Data }) {
  const list = data.rows.filter((r) => r.weak);
  if (!list.length && !data.weakMastered.length) return null;
  return (
    <Section className="mt-4" title="Слабые места по чекам" description="Один показатель в работе на кассира: сравнение с коллегами точки по частям дня. Кассиры видят только общий уровень без имён." padded>
      <ul className="flex flex-col gap-2" data-testid="weak-team">
        {list.map((r) => {
          const w = r.weak as { label: string; windowLabel: string; mine: string | null; baseline: string; threshold: string; streak: number; streakNeeded: number; tracked: number; peers: { name: string; value: string }[] };
          return (
            <li key={r.userId} className="rounded-lg border px-3 py-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2"><span className="text-sm font-medium">{r.name}</span><span className="text-xs text-muted-foreground">{w.windowLabel}: {w.label.toLowerCase()}</span></div>
              <div className="mt-1 text-xs text-muted-foreground">Сейчас {w.mine ?? "—"} (на старте {w.baseline}, цель-порог {w.threshold}) · серия {w.streak} из {w.streakNeeded}, смен под наблюдением {w.tracked}</div>
              {w.peers.length > 0 && <div className="mt-0.5 text-xs text-muted-foreground">Коллеги: {w.peers.map((p) => `${p.name} — ${p.value}`).join(", ")}</div>}
            </li>
          );
        })}
      </ul>
      {data.weakMastered.length > 0 && (
        <div className="mt-3">
          <div className="mb-1 text-xs font-medium text-muted-foreground">Подтянули за последние 60 дней</div>
          <ul className="flex flex-col gap-1">{data.weakMastered.map((m, i) => <li key={i} className="flex gap-1.5 text-xs"><Check className="mt-px size-3.5 shrink-0 text-olive" aria-hidden /><span>{m.userName}: {m.windowLabel.toLowerCase()}, {m.label.toLowerCase()} — было {m.from}, цель-порог {m.to}</span></li>)}</ul>
        </div>
      )}
    </Section>
  );
}

function SettingsDialog({ data, onClose, onSaved }: { data: Data; onClose: () => void; onSaved: () => void }) {
  const s = data.settings;
  const [budget, setBudget] = useState(rubIn(s.monthlyBudgetKop));
  const [minB, setMinB] = useState(rubIn(s.minBonusKop));
  const [maxB, setMaxB] = useState(rubIn(s.maxBonusKop));
  const [uplift, setUplift] = useState(String(s.normUpliftBp / 100));
  const [defNorm, setDefNorm] = useState(rubIn(s.defaultNormKop));
  const [goals, setGoals] = useState(String(s.goalsPerShift));
  const [goalReward, setGoalReward] = useState(rubIn(s.goalRewardKop));
  const [auto, setAuto] = useState(s.autoActivateGoals);
  const [coach, setCoach] = useState(s.coachEnabled);
  const [gWeak, setGWeak] = useState(s.goalsWeakSpot);
  const [gExpiry, setGExpiry] = useState(s.goalsExpiry);
  const [gGeneric, setGGeneric] = useState(s.goalsGeneric);
  const [horizon, setHorizon] = useState(String(s.expiryHorizonDays));
  const [catDays, setCatDays] = useState(Object.entries((s.expiryCategoryDays as Record<string, number> | null) ?? {}).map(([k, v]) => `${k}: ${v}`).join("\n"));
  const [share, setShare] = useState(String(s.expiryBonusShareBp / 100));
  const [minUnit, setMinUnit] = useState(rubIn(s.expiryMinUnitKop));
  const [maxUnit, setMaxUnit] = useState(rubIn(s.expiryMaxUnitKop));
  const [streak, setStreak] = useState(String(s.weakSpotStreak));
  const saved = (s.metricRewards as { key: string; rewardKop: number; enabled: boolean }[] | null) ?? [];
  const [metrics, setMetrics] = useState(data.metrics.map((m) => { const x = saved.find((y) => y.key === m.key); return { key: m.key, label: m.label, unit: m.unit, auto: m.auto, rewardKop: x ? x.rewardKop : m.defaultRewardKop, enabled: x ? x.enabled : m.auto }; }));
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const v = [budget, minB, maxB, defNorm, goalReward, minUnit, maxUnit].map((x) => parseRubles(x || "0"));
    if (v.some((x) => x === null)) return toast.error("Проверьте суммы");
    const cats: Record<string, number> = {};
    for (const line of catDays.split("\n")) {
      const m = line.match(/^\s*(.+?)\s*[:=]\s*(\d{1,2})\s*$/);
      if (line.trim() && !m) return toast.error(`Срок по категории: «${line.trim()}» — формат «Категория: дней»`);
      if (m) cats[m[1]] = Number(m[2]);
    }
    try {
      await api("PATCH", "/earnings/settings", {
        monthlyBudgetKop: v[0], minBonusKop: v[1], maxBonusKop: v[2], defaultNormKop: v[3], goalRewardKop: v[4],
        normUpliftBp: Math.round(Number(uplift.replace(",", ".")) * 100) || 0, goalsPerShift: Math.min(3, Math.max(1, Number(goals) || 3)), autoActivateGoals: auto, coachEnabled: coach,
        metricRewards: metrics.map((m) => ({ key: m.key, rewardKop: m.rewardKop, enabled: m.enabled })),
        goalsWeakSpot: gWeak, goalsExpiry: gExpiry, goalsGeneric: gGeneric, expiryHorizonDays: Math.min(60, Math.max(0, Number(horizon) || 0)), expiryCategoryDays: Object.keys(cats).length ? cats : null,
        expiryBonusShareBp: Math.round(Math.min(60, Math.max(0, Number(share.replace(",", ".")) || 0)) * 100), expiryMinUnitKop: v[5], expiryMaxUnitKop: v[6], weakSpotStreak: Math.min(10, Math.max(1, Number(streak) || 3)),
      });
      toast.success("Правила сохранены"); onSaved(); onClose();
    } catch (e2) { err(e2); }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader><DialogTitle>Правила мотивации</DialogTitle><DialogDescription>Общий месячный бюджет бонусов и границы сумм. Коуч ставит цели только в этих рамках.</DialogDescription></DialogHeader>
        <form onSubmit={save} className="grid gap-3">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Field label="Бюджет бонусов в месяц, ₽"><Input inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} /></Field>
            <Field label="Мин. бонус, ₽"><Input inputMode="decimal" value={minB} onChange={(e) => setMinB(e.target.value)} /></Field>
            <Field label="Макс. бонус, ₽"><Input inputMode="decimal" value={maxB} onChange={(e) => setMaxB(e.target.value)} /></Field>
            <Field label="Норма выше обычного, %" hint="рекомендуем 5–10%"><Input inputMode="decimal" value={uplift} onChange={(e) => setUplift(e.target.value)} /></Field>
            <Field label="Норма новичка, ₽" hint="пока у точки нет истории"><Input inputMode="decimal" value={defNorm} onChange={(e) => setDefNorm(e.target.value)} /></Field>
            <Field label="Целей на смену"><Select value={goals} onValueChange={setGoals}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{["1", "2", "3"].map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent></Select></Field>
            <Field label="Базовая награда за цель, ₽"><Input inputMode="decimal" value={goalReward} onChange={(e) => setGoalReward(e.target.value)} /></Field>
          </div>
          <Toggle label="Персональный коуч включён" checked={coach} onChange={setCoach} />
          <Toggle label="Цели коуча активны сразу" checked={auto} onChange={setAuto} hint="Выключите, чтобы одобрять каждую цель вручную" />
          <div className="rounded-lg border p-3">
            <div className="mb-2 text-xs font-medium text-muted-foreground">Виды целей (не больше трёх на кассира за смену, сроки годности — первыми)</div>
            <div className="grid gap-2">
              <Toggle label="Сроки годности" checked={gExpiry} onChange={setGExpiry} hint="«Продайте до срока»: бонус за штуку из сэкономленного списания" />
              <Toggle label="Слабые места по чекам" checked={gWeak} onChange={setGWeak} hint="Одна задача за раз по самому дорогому разрыву с коллегами" />
              <Toggle label="Обычные цели" checked={gGeneric} onChange={setGGeneric} hint="Средний чек, товар дня, число чеков" />
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Field label="Горизонт срока, дней" hint="искать партии, срок которых в этих днях"><Input inputMode="numeric" value={horizon} onChange={(e) => setHorizon(e.target.value)} /></Field>
              <Field label="Бонус, % от себестоимости" hint="платим из спасённого"><Input inputMode="decimal" value={share} onChange={(e) => setShare(e.target.value)} /></Field>
              <Field label="Смен подряд до следующего слабого места"><Input inputMode="numeric" value={streak} onChange={(e) => setStreak(e.target.value)} /></Field>
              <Field label="Бонус за штуку от, ₽"><Input inputMode="decimal" value={minUnit} onChange={(e) => setMinUnit(e.target.value)} /></Field>
              <Field label="Бонус за штуку до, ₽"><Input inputMode="decimal" value={maxUnit} onChange={(e) => setMaxUnit(e.target.value)} /></Field>
            </div>
            <Field label="Свои сроки по категориям" hint="по строке: «Категория: дней», например «Рыба: 3»"><textarea className="min-h-16 w-full rounded-lg border bg-transparent px-3 py-2 text-sm" value={catDays} onChange={(e) => setCatDays(e.target.value)} /></Field>
          </div>
          <div>
            <div className="mb-1.5 text-xs font-medium text-muted-foreground">Показатели ролей</div>
            <div className="flex flex-col gap-1.5">
              {metrics.map((m, i) => (
                <div key={m.key} className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2">
                  <Switch checked={m.enabled} onCheckedChange={(v) => setMetrics(metrics.map((x, j) => (j === i ? { ...x, enabled: v } : x)))} aria-label={m.label} />
                  <div className="min-w-0 flex-1"><div className="break-words text-sm">{m.label}</div><div className="text-[11px] text-muted-foreground">{m.auto ? "считается по данным системы" : "задача, подтверждает руководитель"} · {m.unit}</div></div>
                  <Input className="h-8 w-24" inputMode="decimal" value={rubIn(m.rewardKop)} onChange={(e) => { const k = parseRubles(e.target.value || "0"); if (k !== null) setMetrics(metrics.map((x, j) => (j === i ? { ...x, rewardKop: k } : x))); }} aria-label={`Сумма: ${m.label}`} />
                </div>
              ))}
            </div>
          </div>
          <DialogFooter><Button type="button" variant="ghost" onClick={onClose}>Отмена</Button><Button type="submit">Сохранить</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface Sheet { month: string; status: string; preview: boolean; partial?: boolean; totalKop: number; lines: { userId: string; name: string; role: string; payMode: string; shifts: number; baseKop: number; normKop: number; goalsKop: number; tasksKop: number; metricsKop: number; penaltiesKop: number; adjustKop: number; totalKop: number }[]; approvedAt?: string | null }

function PayrollDialog({ month, canApprove, onClose, onSaved }: { month: string; canApprove: boolean; onClose: () => void; onSaved: () => void }) {
  const confirm = useConfirm();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let alive = true;
    api<Sheet>("GET", `/earnings/payroll/${month}`).then((x) => { if (alive) setSheet(x); }).catch(err);
    return () => { alive = false; };
  }, [month, nonce]);
  async function approve() {
    if (!(await confirm({ title: `Утвердить расчётный лист за ${formatMonth(month)}?`, description: `В финансах появится плановый расход «Заработная плата» на ${formatRub(sheet?.totalKop ?? 0)}. Выплату проводит бухгалтерия.` }))) return;
    try { setSheet(await api<Sheet>("POST", `/earnings/payroll/${month}/approve`, {})); toast.success("Лист утверждён, начисление создано в финансах"); onSaved(); } catch (e) { err(e); }
  }
  async function reopen() {
    if (!(await confirm({ title: "Вернуть лист в черновик?", description: "Плановое начисление в финансах будет отменено.", destructive: true }))) return;
    try { await api("POST", `/earnings/payroll/${month}/reopen`, {}); toast.success("Лист снова черновик"); setNonce((n) => n + 1); onSaved(); } catch (e) { err(e); }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Расчётный лист · {formatMonth(month)}</DialogTitle>
          <DialogDescription>{sheet?.status === "APPROVED" ? "Утверждён — начисление ФОТ создано в финансах." : sheet?.partial ? "Месяц ещё идёт: цифры на сегодня, оклад — пропорционально дням." : "Черновик: проверьте и утвердите."} Суммы до налогов и удержаний.</DialogDescription>
        </DialogHeader>
        {!sheet ? <div className="py-8 text-center text-sm text-muted-foreground"><RefreshCw className="mx-auto mb-2 size-4 animate-spin" />Считаем…</div> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-2 pr-2 font-medium">Сотрудник</th><th className="hidden px-2 text-right font-medium sm:table-cell">Смен</th><th className="px-2 text-right font-medium">База</th><th className="px-2 text-right font-medium">Бонусы</th><th className="hidden px-2 text-right font-medium sm:table-cell">Штрафы</th><th className="pl-2 text-right font-medium">Итого</th></tr></thead>
              <tbody>
                {sheet.lines.map((l) => (
                  <tr key={l.userId} className="border-b last:border-0">
                    <td className="py-2 pr-2"><div className="font-medium">{l.name}</div><div className="text-xs text-muted-foreground">{ROLE_LABELS[l.role as keyof typeof ROLE_LABELS]}</div></td>
                    <td className="num hidden px-2 text-right sm:table-cell">{l.shifts}</td>
                    <td className="num px-1 text-right whitespace-nowrap sm:px-2">{formatRub(l.baseKop)}</td>
                    <td className="num px-1 text-right whitespace-nowrap text-olive sm:px-2">+{formatRub(l.normKop + l.goalsKop + l.tasksKop + l.metricsKop + l.adjustKop)}</td>
                    <td className="num hidden px-2 text-right text-destructive sm:table-cell">{l.penaltiesKop ? formatRub(l.penaltiesKop) : "—"}</td>
                    <td className="num pl-1 text-right whitespace-nowrap font-semibold sm:pl-2">{formatRub(l.totalKop)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="flex items-baseline justify-between gap-3 border-t pt-3"><span className="font-medium">Итого к начислению</span><span className="num text-base font-semibold">{formatRub(sheet.totalKop)}</span></div>
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Закрыть</Button>
          {sheet && sheet.status === "APPROVED" && canApprove && <Button variant="outline" onClick={reopen}>Вернуть в черновик</Button>}
          {sheet && sheet.status !== "APPROVED" && <Button onClick={approve} disabled={!canApprove || !sheet.totalKop} title={canApprove ? undefined : "Утверждает финансист, бухгалтер или собственник"}><Check data-icon="inline-start" />Утвердить и начислить</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
