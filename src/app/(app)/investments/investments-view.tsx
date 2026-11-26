"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, Plus, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, Metric, PageHeader, Pill, Section } from "@/components/kit/page";
import { DataTable } from "@/components/kit/data-table";
import { EntityFormDialog } from "@/components/kit/entity-form";
import { OP_TONE } from "@/components/kit/tones";
import {
  CONTRIBUTION_TYPE_LABELS, LOAN_STATUS_LABELS, OPERATION_STATUS_LABELS, PAYOUT_TYPE_LABELS, REPAYMENT_KIND_LABELS, SHARE_STATUS_LABELS,
} from "@/lib/labels";
import { formatDate } from "@/lib/dates";
import { formatBp, formatRub } from "@/lib/money";
import { api } from "@/lib/api-client";
import type { overview } from "@/server/services/investments";
import { participantFields } from "./fields";
import { Scenario } from "./scenario";

type Data = Awaited<ReturnType<typeof overview>>;

const HISTORY_KIND: Record<string, string> = { contribution: "Вклад", loan: "Заём участника", repayment: "Погашение займа", payout: "Выплата" };
function typeLabel(kind: string, type: string) {
  if (kind === "contribution") return CONTRIBUTION_TYPE_LABELS[type as keyof typeof CONTRIBUTION_TYPE_LABELS];
  if (kind === "repayment") return REPAYMENT_KIND_LABELS[type as keyof typeof REPAYMENT_KIND_LABELS];
  if (kind === "payout") return PAYOUT_TYPE_LABELS[type as keyof typeof PAYOUT_TYPE_LABELS];
  return "";
}
function statusLabel(kind: string, s: string) {
  return kind === "loan" ? LOAN_STATUS_LABELS[s as keyof typeof LOAN_STATUS_LABELS] : OPERATION_STATUS_LABELS[s as keyof typeof OPERATION_STATUS_LABELS];
}

export function InvestmentsView({ data, entities, canEdit }: { data: Data; entities: { value: string; label: string }[]; canEdit: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const t = data.totals;
  const none = data.participants.length === 0;
  return (
    <>
      <PageHeader
        title="Инвестиции и собственники"
        description="Участники ООО, вклады, займы участников и выплаты. Займы учитываются отдельно от вкладов и долей."
        actions={canEdit && <Button size="sm" onClick={() => setOpen(true)}><Plus /> Участник</Button>}
      />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Metric label="Оплачено в уставный капитал" value={formatRub(t.charterPaid)} empty={none} />
        <Metric label="Прочие вложения (проведено)" value={formatRub(t.investmentsPaid)} empty={none} hint={t.contributionsPlanned ? `ещё запланировано ${formatRub(t.contributionsPlanned)}` : undefined} />
        <Metric label="Займы участников: долг" value={formatRub(t.loansOutstanding)} empty={none} hint={t.loansIssued ? `выдано ${formatRub(t.loansIssued)}` : undefined} />
        <Metric label="Выплачено участникам" value={formatRub(t.dividendsPaid + t.returnsPaid + t.interestPaid)} empty={none} hint="дивиденды, возвраты, проценты" />
      </div>

      <div className={data.shares.complete ? "mb-4 rounded-xl border bg-card p-3 text-sm" : "mb-4 flex gap-2 rounded-xl border border-warning/40 bg-warning-soft p-3 text-sm dark:bg-warning/10"}>
        {!data.shares.complete && <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />}
        <div><b>Доли:</b> {data.shares.message}</div>
      </div>

      <Section title="Участники">
        {none ? (
          <EmptyState icon={<Users />} title="Участники не внесены" description="Состав участников ООО и доли пока не определены. Добавьте участников, когда будут известны — система ничего не предполагает." action={canEdit && <Button size="sm" onClick={() => setOpen(true)}><Plus /> Добавить участника</Button>} />
        ) : (
          <DataTable
            rows={data.participants}
            onRowClick={(p) => router.push(`/investments/${p.id}`)}
            columns={[
              { key: "name", header: "Участник", sort: (p) => p.displayName, cell: (p) => <Link href={`/investments/${p.id}`} className="font-medium hover:underline">{p.displayName}</Link> },
              { key: "share", header: "Доля", align: "right", sort: (p) => p.shareBp ?? -1, cell: (p) => (p.shareBp == null ? <span className="text-muted-foreground">не определена</span> : formatBp(p.shareBp)) },
              { key: "status", header: "Статус доли", hideSm: true, cell: (p) => <Pill tone={p.shareStatus === "REGISTERED" ? "olive" : p.shareStatus === "NOT_DEFINED" ? "neutral" : "info"}>{SHARE_STATUS_LABELS[p.shareStatus]}</Pill> },
              { key: "charter", header: "В УК", align: "right", hideSm: true, cell: (p) => formatRub(p.figures.charterPaid) },
              { key: "inv", header: "Вложения", align: "right", cell: (p) => formatRub(p.figures.investmentsPaid) },
              { key: "loans", header: "Долг по займам", align: "right", hideSm: true, cell: (p) => formatRub(p.figures.loansOutstanding) },
              { key: "paid", header: "Выплачено", align: "right", hideSm: true, cell: (p) => formatRub(p.figures.dividendsPaid + p.figures.returnsPaid + p.figures.interestPaid) },
            ]}
          />
        )}
      </Section>

      <div className="mt-4 grid gap-4 lg:grid-cols-5">
        <Section padded title="История операций" className="lg:col-span-3">
          {data.history.length === 0 ? (
            <EmptyState title="Операций нет" />
          ) : (
            <ul className="divide-y text-sm">
              {data.history.slice(0, 30).map((h) => (
                <li key={`${h.kind}-${h.id}`} className="flex items-center gap-3 py-2">
                  <span className="num w-20 shrink-0 text-xs text-muted-foreground">{formatDate(h.date)}</span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate">{h.participant}: {HISTORY_KIND[h.kind]}</div>
                    <div className="text-xs text-muted-foreground">{typeLabel(h.kind, h.type)}</div>
                  </div>
                  <Pill tone={OP_TONE[h.status]}>{statusLabel(h.kind, h.status)}</Pill>
                  <span className="num w-28 text-right font-medium">{formatRub(h.amountKop)}</span>
                </li>
              ))}
            </ul>
          )}
        </Section>
        <Section padded title="Сценарный калькулятор" description="Расчёт «что если». Ничего не сохраняет и не создаёт выплат." className="lg:col-span-2">
          <Scenario participants={data.participants.map((p) => ({ id: p.id, name: p.displayName, shareBp: p.shareBp }))} />
        </Section>
      </div>

      <EntityFormDialog
        open={open}
        onOpenChange={setOpen}
        title="Новый участник"
        fields={participantFields(entities)}
        initial={{ kind: "PERSON", legalEntityId: entities[0]?.value, shareStatus: "NOT_DEFINED" }}
        onSubmit={async (payload) => {
          if (payload.shareStatus === "NOT_DEFINED") payload.shareBp = null;
          const p = await api<{ id: string }>("POST", "/participants", payload);
          toast.success("Участник добавлен");
          router.push(`/investments/${p.id}`);
        }}
      />
    </>
  );
}
