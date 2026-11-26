"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader, Pill, Section } from "@/components/kit/page";
import { DataTable } from "@/components/kit/data-table";
import { EntityFormDialog } from "@/components/kit/entity-form";
import { ACCOUNT_TYPE_LABELS } from "@/lib/labels";
import { formatDate, todayMsk } from "@/lib/dates";
import { formatRub } from "@/lib/money";
import { api } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import type { listAccounts } from "@/server/services/finance";
import { accountFields } from "../fields";

type Account = Awaited<ReturnType<typeof listAccounts>>[number];
type Opt = { value: string; label: string }[];

export function AccountsView({ accounts, entities, outlets, canManage }: { accounts: Account[]; entities: Opt; outlets: Opt; canManage: boolean }) {
  const router = useRouter();
  const [form, setForm] = useState<{ open: boolean; acc?: Account }>({ open: false });
  const active = accounts.filter((a) => !a.isArchived);
  const total = active.reduce((s, a) => s + (a.balanceKop ?? 0), 0);
  return (
    <>
      <PageHeader
        title="Счета и кассы"
        description="Остаток = начальный остаток + проведённые операции после даты начала учёта."
        actions={canManage && entities.length > 0 && <Button size="sm" onClick={() => setForm({ open: true })}><Plus /> Счёт</Button>}
      />
      <Section title={active.length ? <span>Всего на счетах: <span className="num">{formatRub(total)}</span></span> : undefined}>
        <DataTable
          rows={accounts}
          empty={<EmptyState title="Счета не заведены" description={canManage ? "Добавьте расчётный счёт, кассу или эквайринг." : "Счета заводит администратор."} />}
          columns={[
            { key: "name", header: "Счёт", sort: (a) => a.name, cell: (a) => <div><div className={cn("font-medium", a.isArchived && "text-muted-foreground line-through")}>{a.name}</div><div className="text-xs text-muted-foreground">{[a.bankName, outlets.find((o) => o.value === a.outletId)?.label].filter(Boolean).join(" · ")}</div></div> },
            { key: "type", header: "Тип", cell: (a) => <Pill>{ACCOUNT_TYPE_LABELS[a.type as keyof typeof ACCOUNT_TYPE_LABELS]}</Pill> },
            { key: "entity", header: "Юрлицо", hideSm: true, cell: (a) => <span className="text-xs">{entities.find((e) => e.value === a.legalEntityId)?.label}</span> },
            { key: "start", header: "Учёт с", hideSm: true, cell: (a) => <span className="num text-xs">{a.openingDate ? formatDate(a.openingDate) : "—"}</span> },
            { key: "balance", header: "Остаток", align: "right", sort: (a) => a.balanceKop ?? 0, cell: (a) => <span className={cn("font-medium", (a.balanceKop ?? 0) < 0 && "text-destructive")}>{formatRub(a.balanceKop)}</span> },
          ]}
          actions={canManage ? [
            { label: "Изменить", onSelect: (a) => setForm({ open: true, acc: a }) },
            { label: "В архив", hidden: (a) => a.isArchived, onSelect: async (a) => { await api("PATCH", `/accounts/${a.id}`, { isArchived: true }); toast.success("Счёт в архиве"); router.refresh(); } },
            { label: "Вернуть из архива", hidden: (a) => !a.isArchived, onSelect: async (a) => { await api("PATCH", `/accounts/${a.id}`, { isArchived: false }); router.refresh(); } },
          ] : undefined}
        />
      </Section>
      <EntityFormDialog
        open={form.open}
        onOpenChange={(o) => setForm((f) => ({ ...f, open: o }))}
        title={form.acc ? "Счёт" : "Новый счёт"}
        fields={accountFields(entities, outlets)}
        initial={form.acc ?? { type: "BANK", legalEntityId: entities[0]?.value, openingDate: todayMsk(), openingBalanceKop: 0 }}
        onSubmit={async (payload) => {
          if (form.acc) await api("PATCH", `/accounts/${form.acc.id}`, payload);
          else await api("POST", "/accounts", payload);
          toast.success("Сохранено");
          router.refresh();
        }}
      />
    </>
  );
}
