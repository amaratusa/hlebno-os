"use client";

import { useRouter } from "next/navigation";
import { FileText } from "lucide-react";
import { ResourceManager } from "@/components/kit/resource-manager";
import { ExportMenu } from "@/components/kit/export-menu";
import { Pill } from "@/components/kit/page";
import { formatRub } from "@/lib/money";
import { addDays, formatDate, todayMsk } from "@/lib/dates";
import { DOCUMENT_STATUS_LABELS, DOCUMENT_TYPE_LABELS, options } from "@/lib/labels";
import { documentFields } from "./fields";

type Opt = { value: string; label: string };
export interface DocRow {
  id: string; title: string; type: keyof typeof DOCUMENT_TYPE_LABELS; number: string | null; docDate: string | null; validUntil: string | null; counterparty: string | null;
  amountKop: number | null; status: keyof typeof DOCUMENT_STATUS_LABELS; supplier: { id: string; name: string } | null; legalEntityId: string | null; notes: string | null; [k: string]: unknown;
}

export function ValidityPill({ d }: { d: string | null }) {
  if (!d) return <span className="text-muted-foreground">бессрочно</span>;
  const today = todayMsk();
  return <Pill tone={d < today ? "danger" : d <= addDays(today, 30) ? "warning" : "neutral"}>до {formatDate(d)}</Pill>;
}

export function DocumentsView({ rows, entities, suppliers, canEdit }: { rows: DocRow[]; entities: Opt[]; suppliers: Opt[]; canEdit: boolean }) {
  const router = useRouter();
  return (
    <ResourceManager<DocRow>
      title="Документы"
      description="Единый реестр: договоры, лицензии, сертификаты, аренда, кадровые документы. Файлы прикрепляются в карточке документа; сроки действия отслеживаются в уведомлениях."
      apiPath="/documents"
      entityLabel="Документ"
      newLabel="Документ"
      rows={rows}
      canEdit={canEdit}
      createInitial={{ type: "CONTRACT", status: "ACTIVE" }}
      fields={documentFields(entities, suppliers)}
      onRowClick={(r) => router.push(`/documents/${r.id}`)}
      onCreated={(r) => router.push(`/documents/${r.id}`)}
      deleteHint="Документ с прикреплёнными файлами удалить нельзя — сначала удалите файлы или переведите его в архив."
      headerActions={<ExportMenu kind="documents" />}
      search={(r) => `${r.title} ${r.number ?? ""} ${r.counterparty ?? ""} ${r.supplier?.name ?? ""}`}
      searchPlaceholder="Название, номер, контрагент"
      filters={[
        { key: "t", label: "Тип", options: options(DOCUMENT_TYPE_LABELS), get: (r) => r.type },
        { key: "s", label: "Статус", options: options(DOCUMENT_STATUS_LABELS), get: (r) => r.status },
        { key: "exp", label: "Срок", options: [{ value: "soon", label: "Истекает ≤ 30 дн." }, { value: "expired", label: "Истёк" }], get: () => null,
          match: (r, v) => !!r.validUntil && (v === "expired" ? r.validUntil < todayMsk() : r.validUntil >= todayMsk() && r.validUntil <= addDays(todayMsk(), 30)) },
      ]}
      empty={{ icon: <FileText />, title: "Документов нет", description: "Заведите договоры аренды, поставки, лицензии и сертификаты — система напомнит об окончании сроков." }}
      columns={[
        { key: "t", header: "Документ", sort: (r) => r.title, cell: (r) => (
          <div className="min-w-0"><div className="truncate font-medium">{r.title}</div><div className="truncate text-xs text-muted-foreground">{DOCUMENT_TYPE_LABELS[r.type]}{r.number ? ` № ${r.number}` : ""}{r.docDate ? ` от ${formatDate(r.docDate)}` : ""}{r.supplier ? ` · ${r.supplier.name}` : r.counterparty ? ` · ${r.counterparty}` : ""}</div></div>
        ) },
        { key: "sum", header: "Сумма", align: "right", hideSm: true, sort: (r) => r.amountKop, cell: (r) => <span className="num">{r.amountKop === null ? "—" : formatRub(r.amountKop)}</span> },
        { key: "v", header: "Срок", sort: (r) => r.validUntil, cell: (r) => <ValidityPill d={r.validUntil} /> },
        { key: "s", header: "Статус", hideSm: true, cell: (r) => <Pill tone={r.status === "ACTIVE" ? "olive" : r.status === "EXPIRED" ? "danger" : "neutral"}>{DOCUMENT_STATUS_LABELS[r.status]}</Pill> },
      ]}
    />
  );
}
