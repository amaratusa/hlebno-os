"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeft, Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader, Pill, Section } from "@/components/kit/page";
import { EntityFormDialog } from "@/components/kit/entity-form";
import { Attachments } from "@/components/kit/attachments";
import { useConfirm } from "@/components/kit/confirm";
import { api } from "@/lib/api-client";
import { formatRub } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import { DOCUMENT_STATUS_LABELS, DOCUMENT_TYPE_LABELS } from "@/lib/labels";
import { documentFields } from "../fields";
import { ValidityPill, type DocRow } from "../documents-view";

type Opt = { value: string; label: string };

export function DocumentCard({ doc, attachments, entities, suppliers, canEdit }: { doc: DocRow; attachments: { id: string; fileName: string; sizeBytes: number; mimeType: string; createdAt: string }[]; entities: Opt[]; suppliers: Opt[]; canEdit: boolean }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [edit, setEdit] = useState(false);
  const info: [string, React.ReactNode][] = [
    ["Тип", DOCUMENT_TYPE_LABELS[doc.type]], ["Номер", doc.number ?? "—"], ["Дата", doc.docDate ? formatDate(doc.docDate) : "—"], ["Действует", <ValidityPill key="v" d={doc.validUntil} />],
    ["Сумма", doc.amountKop === null ? "—" : formatRub(doc.amountKop)], ["Юрлицо", entities.find((e) => e.value === doc.legalEntityId)?.label ?? "Общий для сети"],
    ["Контрагент", doc.supplier ? <Link key="s" className="hover:underline" href={`/suppliers/${doc.supplier.id}`}>{doc.supplier.name}</Link> : doc.counterparty ?? "—"],
  ];
  return (
    <>
      <Link href="/documents" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> Документы</Link>
      <PageHeader
        title={doc.title}
        eyebrow={<Pill tone={doc.status === "ACTIVE" ? "olive" : doc.status === "EXPIRED" ? "danger" : "neutral"}>{DOCUMENT_STATUS_LABELS[doc.status]}</Pill>}
        actions={canEdit && (
          <>
            <Button size="sm" variant="outline" onClick={async () => {
              if (!(await confirm({ title: "Удалить документ?", confirmLabel: "Удалить", destructive: true }))) return;
              try { await api("DELETE", `/documents/${doc.id}`); toast.success("Удалено"); router.push("/documents"); } catch (e) { toast.error(e instanceof Error ? e.message : "Ошибка"); }
            }}><Trash2 /> Удалить</Button>
            <Button size="sm" onClick={() => setEdit(true)}><Pencil /> Изменить</Button>
          </>
        )}
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Section padded title="Реквизиты">
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            {info.map(([k, v]) => <div key={k}><dt className="text-xs text-muted-foreground">{k}</dt><dd>{v}</dd></div>)}
          </dl>
          {doc.notes && <p className="mt-4 border-t pt-4 text-sm whitespace-pre-line">{doc.notes}</p>}
        </Section>
        <Section padded title="Файлы" description="Скан, PDF, приложения. До 15 МБ на файл.">
          <Attachments entityType="document" entityId={doc.id} items={attachments} canEdit={canEdit} />
        </Section>
      </div>
      <EntityFormDialog open={edit} onOpenChange={setEdit} title="Изменить документ" fields={documentFields(entities, suppliers)} initial={doc}
        onSubmit={async (p) => { await api("PATCH", `/documents/${doc.id}`, p); toast.success("Сохранено"); router.refresh(); }} />
    </>
  );
}
