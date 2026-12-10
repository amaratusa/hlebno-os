"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { ArrowLeftRight, Download, Plus, Repeat } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EmptyState, Metric, PageHeader, Pill, Section } from "@/components/kit/page";
import { DataTable } from "@/components/kit/data-table";
import { EntityFormDialog } from "@/components/kit/entity-form";
import { useConfirm } from "@/components/kit/confirm";
import { TX_STATUS_TONE } from "@/components/kit/tones";
import { RECURRENCE_LABELS, TX_KIND_LABELS, TX_STATUS_LABELS, options } from "@/lib/labels";
import { formatDate, todayMsk } from "@/lib/dates";
import { formatRub } from "@/lib/money";
import { api, ApiError } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import type { listTransactions } from "@/server/services/finance";
import { PeriodPicker } from "./period-picker";
import { txFields } from "./fields";

type Tx = Awaited<ReturnType<typeof listTransactions>>[number];
type Opt = { value: string; label: string }[];

export function TransactionsView(props: {
  txs: Tx[];
  period: { from: string; to: string };
  initialStatus?: string;
  initialSearch?: string;
  accounts: Opt;
  incomeCats: Opt;
  expenseCats: Opt;
  outlets: Opt;
  suppliers: Opt;
  perms: { view: boolean; edit: boolean; approve: boolean; export: boolean; request: boolean; approveOwn?: boolean };
  /** Текущий пользователь: свою заявку на расход согласует другой человек (кроме собственника и гендиректора). */
  me?: string;
}) {
  const { txs, perms } = props;
  const router = useRouter();
  const confirm = useConfirm();
  const [form, setForm] = useState<{ open: boolean; tx?: Tx }>({ open: false });
  const requestOnly = !perms.edit;
  const refresh = () => router.refresh();
  const today = todayMsk();

  async function run(fn: () => Promise<unknown>, msg: string) {
    try { await fn(); toast.success(msg); refresh(); } catch (e) {
      if (e instanceof ApiError && e.status === 403) { toast.error(e.message || "Недостаточно прав для этого действия"); return; }
      toast.error(e instanceof ApiError ? e.message : "Ошибка");
    }
  }
  /** Согласовать или отклонить можно чужую заявку; свою — только собственнику и гендиректору (иначе сервер ответит 403). */
  const canDecide = (t: Tx) => perms.approve && t.status === "PENDING_APPROVAL" && (perms.approveOwn || !props.me || t.createdById !== props.me);
  const ownPending = (t: Tx) => perms.approve && !perms.approveOwn && t.status === "PENDING_APPROVAL" && !!props.me && t.createdById === props.me;

  const completed = txs.filter((t) => t.status === "COMPLETED" && t.date >= props.period.from && t.date <= props.period.to);
  const income = completed.filter((t) => t.kind === "INCOME").reduce((a, t) => a + t.amountKop, 0);
  const expense = completed.filter((t) => t.kind === "EXPENSE").reduce((a, t) => a + t.amountKop, 0);
  const pending = txs.filter((t) => t.status === "PENDING_APPROVAL").length;
  const exportUrl = (format: string) => `/api/v1/export/transactions?from=${props.period.from}&to=${props.period.to}&format=${format}`;

  return (
    <>
      <PageHeader
        title={requestOnly ? "Мои заявки на расход" : "Финансовые операции"}
        description={requestOnly ? "Заявки уходят на согласование финансовому менеджеру." : "Ручной ввод и импорт. Управленческий учёт, не заменяет бухгалтерию."}
        actions={
          <>
            {perms.view && <PeriodPicker from={props.period.from} to={props.period.to} />}
            {perms.export && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild><Button variant="outline" size="sm"><Download /> Экспорт</Button></DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem asChild><a href={exportUrl("xlsx")}>Excel (.xlsx)</a></DropdownMenuItem>
                  <DropdownMenuItem asChild><a href={exportUrl("pdf")}>PDF</a></DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {(perms.edit || perms.request) && props.accounts.length > 0 && (
              <Button size="sm" onClick={() => setForm({ open: true })}><Plus /> {requestOnly ? "Заявка на расход" : "Операция"}</Button>
            )}
          </>
        }
      />
      {perms.view && (
        <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
          <Metric label="Поступления (проведено)" value={formatRub(income)} tone="olive" empty={!completed.length} />
          <Metric label="Расходы (проведено)" value={formatRub(expense)} empty={!completed.length} />
          <Metric label="Сальдо за период" value={formatRub(income - expense, { sign: true })} tone={income - expense < 0 ? "danger" : "default"} empty={!completed.length} />
          <Metric label="На согласовании" value={String(pending)} tone={pending ? "warning" : "default"} />
        </div>
      )}
      <Section>
        <DataTable
          rows={txs}
          search={(t) => `${t.description} ${t.counterparty ?? ""} ${t.category?.name ?? ""} ${t.supplier?.name ?? ""}`}
          searchPlaceholder="Описание, контрагент, статья"
          initialSearch={props.initialSearch}
          initialFilters={props.initialStatus ? { status: props.initialStatus } : {}}
          initialSort={{ key: "date", dir: "desc" }}
          filters={[
            { key: "kind", label: "Тип", options: options(TX_KIND_LABELS), get: (t) => t.kind },
            { key: "status", label: "Статус", options: options(TX_STATUS_LABELS), get: (t) => t.status },
            { key: "account", label: "Счёт", options: props.accounts, get: (t) => t.accountId },
          ]}
          empty={
            props.accounts.length === 0 ? (
              <EmptyState title="Нет счетов" description="Сначала добавьте расчётный счёт или кассу в разделе «Счета»." />
            ) : (
              <EmptyState title="Операций нет" description="Добавьте операцию вручную или импортируйте выписку." />
            )
          }
          columns={[
            { key: "date", header: "Дата", sort: (t) => t.date, cell: (t) => <span className={cn("num text-xs", t.status !== "COMPLETED" && t.status !== "CANCELLED" && t.date < today && "text-destructive")}>{formatDate(t.date)}</span> },
            {
              key: "desc", header: "Описание", sort: (t) => t.description,
              cell: (t) => (
                <div className="min-w-[200px]">
                  <div className="flex items-center gap-1.5">
                    {t.kind === "TRANSFER" && <ArrowLeftRight className="size-3 text-muted-foreground" />}
                    {t.recurrence !== "NONE" && <Repeat className="size-3 text-muted-foreground" aria-label={RECURRENCE_LABELS[t.recurrence]} />}
                    <span className="font-medium">{t.description}</span>
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {[t.category?.name ?? (t.kind === "TRANSFER" ? null : "без статьи"), t.counterparty ?? t.supplier?.name, t.outlet?.name].filter(Boolean).join(" · ")}
                  </div>
                </div>
              ),
            },
            { key: "account", header: "Счёт", hideSm: true, cell: (t) => <span className="text-xs">{t.account.name}{t.toAccount ? ` → ${t.toAccount.name}` : ""}</span> },
            { key: "status", header: "Статус", sort: (t) => t.status, cell: (t) => <div><Pill tone={TX_STATUS_TONE[t.status]}>{TX_STATUS_LABELS[t.status]}</Pill>{ownPending(t) && <div className="mt-0.5 text-xs text-muted-foreground">Ваша заявка — согласует другой человек</div>}</div> },
            {
              key: "amount", header: "Сумма", align: "right", sort: (t) => (t.kind === "EXPENSE" ? -t.amountKop : t.amountKop),
              cell: (t) => <span className={cn("font-medium", t.kind === "INCOME" && "text-olive", t.status === "CANCELLED" && "text-muted-foreground line-through")}>{t.kind === "EXPENSE" ? formatRub(-t.amountKop) : t.kind === "INCOME" ? formatRub(t.amountKop, { sign: true }) : formatRub(t.amountKop)}</span>,
            },
          ]}
          actions={[
            { label: "Согласовать", hidden: (t) => !canDecide(t), onSelect: (t) => run(() => api("POST", `/transactions/${t.id}/approve`, { decision: "approve" }), "Расход согласован") },
            { label: "Отклонить", hidden: (t) => !canDecide(t), onSelect: (t) => run(() => api("POST", `/transactions/${t.id}/approve`, { decision: "reject" }), "Расход отклонён") },
            { label: "Отметить проведённой", hidden: (t) => !perms.edit || t.status !== "PLANNED" || t.recurrence !== "NONE", onSelect: (t) => run(() => api("PATCH", `/transactions/${t.id}`, { status: "COMPLETED" }), "Операция проведена") },
            { label: "Изменить", hidden: () => !perms.edit, onSelect: (t) => setForm({ open: true, tx: t }) },
            { label: "Отменить", hidden: (t) => !perms.edit || t.status === "CANCELLED", onSelect: (t) => run(() => api("PATCH", `/transactions/${t.id}`, { status: "CANCELLED" }), "Операция отменена") },
            {
              label: "Удалить", destructive: true, separatorBefore: true, hidden: () => !perms.edit,
              onSelect: async (t) => { if (await confirm({ title: "Удалить операцию?", description: `«${t.description}» на ${formatRub(t.amountKop)}. Действие попадёт в журнал.`, confirmLabel: "Удалить", destructive: true })) await run(() => api("DELETE", `/transactions/${t.id}`), "Операция удалена"); },
            },
          ]}
        />
      </Section>
      <EntityFormDialog
        open={form.open}
        onOpenChange={(o) => setForm((f) => ({ ...f, open: o }))}
        title={form.tx ? "Операция" : requestOnly ? "Заявка на расход" : "Новая операция"}
        description={requestOnly ? "Заявка уйдёт на согласование." : undefined}
        fields={txFields({ ...props, requestOnly })}
        initial={form.tx ?? { kind: "EXPENSE", status: requestOnly ? "PLANNED" : "COMPLETED", date: today, accountId: props.accounts[0]?.value, recurrence: "NONE" }}
        onSubmit={async (payload) => {
          if (requestOnly) payload.status = "PENDING_APPROVAL";
          if (payload.kind !== "TRANSFER") payload.toAccountId = null;
          else { payload.categoryId = null; payload.supplierId = null; payload.counterparty = null; }
          if (!requestOnly && payload.status !== "PLANNED") { payload.recurrence = "NONE"; payload.recurrenceUntil = null; }
          if (form.tx) await api("PATCH", `/transactions/${form.tx.id}`, payload);
          else {
            const r = await api<{ status: string }>("POST", "/transactions", payload);
            if (r.status === "PENDING_APPROVAL") toast.info("Расход отправлен на согласование");
          }
          toast.success("Сохранено");
          refresh();
        }}
      />
    </>
  );
}
