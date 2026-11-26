"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { FileUp, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EmptyState, PageHeader, Pill, Section } from "@/components/kit/page";
import { formatRub } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import { api, ApiError } from "@/lib/api-client";
import { cn } from "@/lib/utils";

type Row = { line: number; date: string; kind: "INCOME" | "EXPENSE"; amountKop: number; description: string; counterparty: string | null; categoryName: string | null; categoryId: string | null; duplicate: boolean };
type Preview = { rows: Row[]; errors: { line: number; message: string }[]; total: number; duplicates: number };

export function ImportView({ accounts }: { accounts: { value: string; label: string }[] }) {
  const [accountId, setAccountId] = useState(accounts[0]?.value ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ imported: number; skipped: number } | null>(null);

  async function send(mode: "preview" | "commit") {
    if (!file || !accountId) return;
    const fd = new FormData();
    fd.set("file", file);
    fd.set("accountId", accountId);
    fd.set("mode", mode);
    setBusy(true);
    try {
      const r = await api<Preview & { imported: number; skipped: number }>("POST", "/finance/import", fd);
      if (mode === "preview") { setPreview(r); setDone(null); }
      else { setDone({ imported: r.imported, skipped: r.skipped }); setPreview(null); toast.success(`Импортировано операций: ${r.imported}`); }
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Не удалось обработать файл");
    } finally { setBusy(false); }
  }

  if (!accounts.length) return (<><PageHeader title="Импорт выписки" /><EmptyState title="Нет счетов" description="Сначала заведите счёт, на который загружается выписка." /></>);

  const fresh = preview?.rows.filter((r) => !r.duplicate) ?? [];
  return (
    <>
      <PageHeader title="Импорт банковской выписки" description="CSV или Excel (.xlsx). Колонки определяются по заголовкам: дата, сумма (или приход/расход), назначение, контрагент, статья. Повторная загрузка того же файла не создаёт дублей." />
      <Section padded>
        <div className="grid gap-4 md:grid-cols-[1fr_1fr_auto] md:items-end">
          <div className="space-y-1.5">
            <Label>Счёт</Label>
            <Select value={accountId} onValueChange={(v) => { setAccountId(v); setPreview(null); }}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{accounts.map((a) => <SelectItem key={a.value} value={a.value}>{a.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="imp-file">Файл</Label>
            <Input id="imp-file" type="file" accept=".csv,.xlsx,.txt" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setPreview(null); setDone(null); }} />
          </div>
          <Button onClick={() => send("preview")} disabled={!file || busy}>{busy ? <Loader2 className="animate-spin" /> : <FileUp />} Проверить</Button>
        </div>
      </Section>

      {done && (
        <Section padded className="mt-4">
          <p className="text-sm">Загружено операций: <b className="num">{done.imported}</b>, пропущено дублей: <b className="num">{done.skipped}</b>. <Link href="/finance" className="underline">Перейти к операциям</Link></p>
        </Section>
      )}

      {preview && (
        <Section padded
          className="mt-4"
          title={`Предпросмотр: ${preview.total} строк`}
          description={`Новых: ${fresh.length}, уже загружено ранее: ${preview.duplicates}, ошибок разбора: ${preview.errors.length}. Операции будут записаны как проведённые.`}
          actions={<Button size="sm" onClick={() => send("commit")} disabled={busy || fresh.length === 0}>Загрузить {fresh.length}</Button>}
        >
          {preview.errors.length > 0 && (
            <ul className="mb-3 space-y-0.5 rounded-lg bg-destructive/10 p-3 text-xs text-destructive">
              {preview.errors.slice(0, 20).map((e) => <li key={e.line}>Строка {e.line}: {e.message}</li>)}
              {preview.errors.length > 20 && <li>…и ещё {preview.errors.length - 20}</li>}
            </ul>
          )}
          <div className="max-h-[480px] overflow-auto">
            <table className="w-full min-w-[620px] text-sm">
              <thead className="sticky top-0 bg-card text-xs text-muted-foreground"><tr className="border-b"><th className="py-2 text-left font-normal">Дата</th><th className="text-left font-normal">Назначение</th><th className="text-left font-normal">Статья</th><th className="text-right font-normal">Сумма</th><th /></tr></thead>
              <tbody>
                {preview.rows.map((r) => (
                  <tr key={r.line} className={cn("border-b last:border-0", r.duplicate && "text-muted-foreground")}>
                    <td className="num py-1.5 text-xs">{formatDate(r.date)}</td>
                    <td><div>{r.description}</div>{r.counterparty && <div className="text-xs text-muted-foreground">{r.counterparty}</div>}</td>
                    <td className="text-xs">{r.categoryName ? (r.categoryId ? r.categoryName : <span className="text-warning">{r.categoryName} (не найдена)</span>) : "—"}</td>
                    <td className={cn("num text-right", r.kind === "INCOME" && "text-olive")}>{formatRub(r.kind === "INCOME" ? r.amountKop : -r.amountKop, { sign: true })}</td>
                    <td className="pl-2 text-right">{r.duplicate && <Pill>дубль</Pill>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}
    </>
  );
}
