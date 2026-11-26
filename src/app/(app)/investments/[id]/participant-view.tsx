"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { ArrowLeft, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, Metric, PageHeader, Pill, Section } from "@/components/kit/page";
import { EntityFormDialog, type Field } from "@/components/kit/entity-form";
import { Attachments } from "@/components/kit/attachments";
import { useConfirm } from "@/components/kit/confirm";
import { OP_TONE } from "@/components/kit/tones";
import {
  CONTRIBUTION_PURPOSE_LABELS, CONTRIBUTION_TYPE_LABELS, LOAN_STATUS_LABELS, OPERATION_STATUS_LABELS,
  PARTICIPANT_KIND_LABELS, PAYOUT_TYPE_LABELS, REPAYMENT_KIND_LABELS, SHARE_STATUS_LABELS,
} from "@/lib/labels";
import { formatDate, todayMsk } from "@/lib/dates";
import { formatBp, formatRub } from "@/lib/money";
import { api, ApiError } from "@/lib/api-client";
import type { getParticipant } from "@/server/services/investments";
import { contributionFields, loanFields, participantFields, payoutFields, repaymentFields } from "../fields";

type Data = Awaited<ReturnType<typeof getParticipant>>;
type FormState = { title: string; fields: Field[]; initial: Record<string, unknown>; submit: (p: Record<string, unknown>) => Promise<unknown> } | null;

export function ParticipantView({ data, entities, canEdit }: { data: Data; entities: { value: string; label: string }[]; canEdit: boolean }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [form, setForm] = useState<FormState>(null);
  const p = data.participant;
  const f = data.figures;
  const today = todayMsk();

  async function remove(url: string, what: string) {
    if (!(await confirm({ title: `Удалить ${what}?`, description: "Действие попадёт в журнал.", confirmLabel: "Удалить", destructive: true }))) return;
    try { await api("DELETE", url); toast.success("Удалено"); router.refresh(); } catch (e) { toast.error(e instanceof ApiError ? e.message : "Ошибка"); }
  }
  const edit = (title: string, fields: Field[], initial: Record<string, unknown>, submit: FormState extends null ? never : NonNullable<FormState>["submit"]) => setForm({ title, fields, initial, submit });
  const rowActions = (onEdit: () => void, delUrl: string, what: string): ReactNode =>
    canEdit && (
      <div className="flex shrink-0 gap-0.5">
        <Button size="icon-sm" variant="ghost" aria-label="Изменить" onClick={onEdit}><Pencil /></Button>
        <Button size="icon-sm" variant="ghost" aria-label="Удалить" onClick={() => remove(delUrl, what)}><Trash2 /></Button>
      </div>
    );

  return (
    <>
      <Link href="/investments" className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"><ArrowLeft className="size-3" /> Инвестиции</Link>
      <PageHeader
        title={p.displayName}
        description={`${PARTICIPANT_KIND_LABELS[p.kind]}${p.contact ? ` · ${p.contact}` : ""}`}
        actions={canEdit && (
          <>
            <Button size="sm" variant="outline" onClick={() => edit("Участник", participantFields(entities), p, async (x) => { if (x.shareStatus === "NOT_DEFINED") x.shareBp = null; return api("PATCH", `/participants/${p.id}`, x); })}><Pencil /> Изменить</Button>
            <Button size="sm" variant="ghost" onClick={async () => { if (await confirm({ title: "Удалить участника?", description: "Будут удалены все его вклады, займы и выплаты.", confirmLabel: "Удалить", destructive: true })) { await api("DELETE", `/participants/${p.id}`); router.push("/investments"); } }}><Trash2 /></Button>
          </>
        )}
      />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Metric label="Доля" value={p.shareBp == null ? "Не определена" : formatBp(p.shareBp)} hint={SHARE_STATUS_LABELS[p.shareStatus]} />
        <Metric label="Оплачено в УК" value={formatRub(f.charterPaid)} hint={p.charterContributionKop != null ? `номинал ${formatRub(p.charterContributionKop)}` : "номинал не указан"} />
        <Metric label="Прочие вложения" value={formatRub(f.investmentsPaid)} hint={f.unvaluedNonCash ? `неоценённых неденежных: ${f.unvaluedNonCash}` : undefined} tone={f.unvaluedNonCash ? "warning" : "default"} />
        <Metric label="Долг ООО по займам" value={formatRub(f.loansOutstanding)} hint={`выплачено: ${formatRub(f.dividendsPaid + f.returnsPaid + f.interestPaid)}`} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section padded title="Вклады" actions={canEdit && <Button size="sm" variant="outline" onClick={() => edit("Новый вклад", contributionFields, { type: "CASH", purpose: "CHARTER_CAPITAL", status: "PLANNED", date: today }, (x) => api("POST", `/participants/${p.id}/contributions`, x))}><Plus /> Вклад</Button>}>
          {p.contributions.length === 0 ? <EmptyState title="Вкладов нет" /> : (
            <ul className="divide-y text-sm">
              {p.contributions.map((c) => (
                <li key={c.id} className="flex items-center gap-3 py-2">
                  <div className="min-w-0 flex-1">
                    <div>{CONTRIBUTION_PURPOSE_LABELS[c.purpose]} · {CONTRIBUTION_TYPE_LABELS[c.type]}</div>
                    <div className="text-xs text-muted-foreground">{formatDate(c.date)}{c.type !== "CASH" && !c.valuationAgreed && " · оценка не согласована"}{c.comment && ` · ${c.comment}`}</div>
                  </div>
                  <Pill tone={OP_TONE[c.status]}>{OPERATION_STATUS_LABELS[c.status]}</Pill>
                  <span className="num w-28 text-right font-medium">{formatRub(c.amountKop)}</span>
                  {rowActions(() => edit("Вклад", contributionFields, c, (x) => api("PATCH", `/contributions/${c.id}`, x)), `/contributions/${c.id}`, "вклад")}
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section padded title="Займы участника ООО" description="Заём — долг ООО перед участником. Не увеличивает долю." actions={canEdit && <Button size="sm" variant="outline" onClick={() => edit("Новый заём", loanFields, { status: "PLANNED", issuedAt: today }, (x) => api("POST", `/participants/${p.id}/loans`, x))}><Plus /> Заём</Button>}>
          {p.loans.length === 0 ? <EmptyState title="Займов нет" /> : (
            <div className="space-y-3">
              {p.loans.map((l) => {
                const repaid = l.repayments.filter((r) => r.status === "COMPLETED" && r.kind === "PRINCIPAL").reduce((s, r) => s + r.amountKop, 0);
                return (
                  <div key={l.id} className="rounded-lg border p-3 text-sm">
                    <div className="flex items-center gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="font-medium num">{formatRub(l.principalKop)}{l.annualRateBp != null && <span className="font-normal text-muted-foreground"> · {formatBp(l.annualRateBp)} годовых</span>}</div>
                        <div className="text-xs text-muted-foreground">с {formatDate(l.issuedAt)}{l.dueDate && ` до ${formatDate(l.dueDate)}`} · погашено {formatRub(repaid)}</div>
                      </div>
                      <Pill tone={OP_TONE[l.status]}>{LOAN_STATUS_LABELS[l.status]}</Pill>
                      {rowActions(() => edit("Заём", loanFields, l, (x) => api("PATCH", `/loans/${l.id}`, x)), `/loans/${l.id}`, "заём")}
                    </div>
                    {l.repayments.length > 0 && (
                      <ul className="mt-2 divide-y border-t text-xs">
                        {l.repayments.map((r) => (
                          <li key={r.id} className="flex items-center gap-2 py-1.5">
                            <span className="num w-20 text-muted-foreground">{formatDate(r.date)}</span>
                            <span className="flex-1">{REPAYMENT_KIND_LABELS[r.kind]}</span>
                            <Pill tone={OP_TONE[r.status]}>{OPERATION_STATUS_LABELS[r.status]}</Pill>
                            <span className="num w-24 text-right">{formatRub(r.amountKop)}</span>
                            {canEdit && <Button size="icon-xs" variant="ghost" aria-label="Удалить погашение" onClick={() => remove(`/repayments/${r.id}`, "погашение")}><Trash2 /></Button>}
                          </li>
                        ))}
                      </ul>
                    )}
                    {canEdit && l.status !== "CANCELLED" && (
                      <Button size="xs" variant="ghost" className="mt-1" onClick={() => edit("Погашение займа", repaymentFields, { kind: "PRINCIPAL", status: "COMPLETED", date: today }, (x) => api("POST", `/loans/${l.id}/repayments`, x))}><Plus /> Погашение</Button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </Section>

        <Section padded title="Выплаты участнику" actions={canEdit && <Button size="sm" variant="outline" onClick={() => edit("Новая выплата", payoutFields, { type: "DIVIDEND", status: "PLANNED", date: today }, (x) => api("POST", `/participants/${p.id}/payouts`, x))}><Plus /> Выплата</Button>}>
          {p.payouts.length === 0 ? <EmptyState title="Выплат нет" /> : (
            <ul className="divide-y text-sm">
              {p.payouts.map((x) => (
                <li key={x.id} className="flex items-center gap-3 py-2">
                  <div className="min-w-0 flex-1">
                    <div>{PAYOUT_TYPE_LABELS[x.type]}</div>
                    <div className="text-xs text-muted-foreground">{formatDate(x.date)}{x.periodLabel && ` · ${x.periodLabel}`}</div>
                  </div>
                  <Pill tone={OP_TONE[x.status]}>{OPERATION_STATUS_LABELS[x.status]}</Pill>
                  <span className="num w-28 text-right font-medium">{formatRub(x.amountKop)}</span>
                  {rowActions(() => edit("Выплата", payoutFields, x, (y) => api("PATCH", `/payouts/${x.id}`, y)), `/payouts/${x.id}`, "выплату")}
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section padded title="Документы" description="Договоры займа, решения, расписки.">
          <Attachments entityType="participant" entityId={p.id} items={data.attachments} canEdit={canEdit} />
        </Section>
      </div>
      {p.notes && <Section padded title="Заметки" className="mt-4"><p className="whitespace-pre-wrap text-sm">{p.notes}</p></Section>}

      {form && (
        <EntityFormDialog
          open
          onOpenChange={(o) => !o && setForm(null)}
          title={form.title}
          fields={form.fields}
          initial={form.initial}
          onSubmit={async (payload) => { await form.submit(payload); toast.success("Сохранено"); router.refresh(); }}
        />
      )}
    </>
  );
}
