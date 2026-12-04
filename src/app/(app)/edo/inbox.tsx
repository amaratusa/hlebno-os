"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { FileSignature, RefreshCw, TestTube2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader, Pill, Section } from "@/components/kit/page";
import { DataTable } from "@/components/kit/data-table";
import { api } from "@/lib/api-client";
import { formatRub } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import { EDO_OPERATOR_LABELS, EDO_STATUS_LABELS, options } from "@/lib/labels";
import { EDO_TONE } from "./labels";
import { EmulatorBanner } from "./emulator-banner";

interface Row {
  id: string; operator: keyof typeof EDO_OPERATOR_LABELS; number: string; docDate: string; sellerName: string; status: keyof typeof EDO_STATUS_LABELS;
  totalKop: number; emulated: boolean; receivedAt: string | null; lineCount: number; unmapped: number; hasWarnings: boolean;
  supplier: { name: string } | null; outlet: { name: string } | null; purchaseOrder: { number: number } | null;
}
interface Overview { operator: string; title: string; emulated: boolean; status: { state: string; message: string } }

export function EdoInbox({ rows, overview, canManage, canSync, canEdit }: { rows: Row[]; overview: Overview; canManage: boolean; canSync: boolean; canEdit: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try { await fn(); router.refresh(); } catch (e) { toast.error(e instanceof Error ? e.message : "Ошибка"); } finally { setBusy(null); }
  };
  const sync = () => run("sync", async () => {
    const r = await api<{ imported: number; errors: { message: string }[] }>("POST", "/edo/sync");
    if (r.errors.length) toast.warning(`Получено: ${r.imported}. Не разобрано: ${r.errors.length} — ${r.errors[0].message}`);
    else toast.success(r.imported ? `Получено документов: ${r.imported}` : "Новых документов нет");
  });
  const simulate = (discrepancy: boolean) => run("sim", async () => {
    await api("POST", "/edo/emulator/incoming", { discrepancy });
    await api("POST", "/edo/sync");
    toast.success(discrepancy ? "Имитирован УПД с расхождениями" : "Имитирован входящий УПД");
  });
  const upload = (f: File) => run("upload", async () => {
    const fd = new FormData(); fd.set("file", f);
    const r = await api<{ doc: { id: string } }>("POST", "/edo/documents/upload", fd);
    toast.success("Файл загружен");
    router.push(`/edo/${r.doc.id}`);
  });

  const actions = (
    <>
      {canEdit && (
        <>
          <input ref={file} type="file" accept=".xml,text/xml,application/xml" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) upload(f); }} />
          <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => file.current?.click()}><Upload /> Загрузить XML</Button>
        </>
      )}
      {canManage && canSync && overview.emulated && <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => simulate(false)}><TestTube2 /> Имитировать входящий</Button>}
      {canSync && <Button size="sm" disabled={busy !== null} onClick={sync}><RefreshCw className={busy === "sync" ? "animate-spin" : ""} /> Получить</Button>}
    </>
  );

  return (
    <>
      <PageHeader title="ЭДО" description="Входящие УПД от поставщиков: сверка с заявкой, приёмка на склад, подпись или отказ." actions={actions} />
      {overview.emulated && <EmulatorBanner />}
      {!overview.emulated && overview.status.state !== "READY" && <p className="mb-4 text-sm text-muted-foreground">{overview.title}: {overview.status.message}</p>}
      <Section>
        <DataTable
          rows={rows}
          onRowClick={(r) => router.push(`/edo/${r.id}`)}
          search={(r) => `${r.number} ${r.sellerName} ${r.supplier?.name ?? ""}`}
          searchPlaceholder="Номер или поставщик"
          filters={[{ key: "st", label: "Статус", options: options(EDO_STATUS_LABELS), get: (r) => r.status }]}
          empty={<EmptyState icon={<FileSignature />} title="Документов нет" description={!canSync ? "Загрузите XML по заявке своей точки. Входящие документы распределяет руководитель." : overview.emulated ? "Нажмите «Имитировать входящий» — в эмуляторе появится учебный УПД по открытой заявке — затем «Получить». Или загрузите XML-файл УПД." : "Нажмите «Получить» или загрузите XML-файл УПД."} />}
          columns={[
            { key: "n", header: "УПД", sort: (r) => r.docDate, cell: (r) => <div className="min-w-0"><div className="font-medium num">№ {r.number}</div><div className="text-xs text-muted-foreground num">{formatDate(r.docDate)}</div></div> },
            { key: "sup", header: "Поставщик", sort: (r) => r.sellerName, cell: (r) => <div className="min-w-0"><div className="truncate">{r.supplier?.name ?? r.sellerName}</div><div className="truncate text-xs text-muted-foreground">{r.supplier ? "" : "нет в справочнике · "}{r.outlet?.name ?? "точка не определена"}{r.purchaseOrder ? ` · заявка №${r.purchaseOrder.number}` : ""}</div></div> },
            { key: "mark", header: "Сверка", hideSm: true, cell: (r) => r.receivedAt ? <Pill tone="olive">Принят на склад</Pill> : r.unmapped ? <Pill tone="warning">Не сопоставлено: {r.unmapped}</Pill> : <span className="text-xs text-muted-foreground">к приёмке</span> },
            { key: "sum", header: "Сумма", align: "right", sort: (r) => r.totalKop, cell: (r) => <span className="num">{formatRub(r.totalKop)}</span> },
            { key: "st", header: "Статус", cell: (r) => <div className="flex flex-col items-start gap-1"><Pill tone={EDO_TONE[r.status]}>{EDO_STATUS_LABELS[r.status]}</Pill>{r.emulated && r.status !== "NEW" && <span className="text-[10px] uppercase tracking-wide text-muted-foreground">эмуляция</span>}</div> },
          ]}
        />
      </Section>
    </>
  );
}
