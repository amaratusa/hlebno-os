"use client";

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { FileUp, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api, ApiError } from "@/lib/api-client";

type Result = { total: number; errors: { line: number; message: string }[]; created?: number; updated?: number; duplicates?: number; preview?: unknown[] };

/** Импорт файла CSV/XLSX: предпросмотр, затем загрузка (commit=true). */
export function ImportDialog({ title, description, url, select, renderPreview, trigger }: {
  title: string;
  description: ReactNode;
  url: string;
  select?: { name: string; label: string; options: { value: string; label: string }[] };
  renderPreview?: (r: Result) => ReactNode;
  trigger?: ReactNode;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [sel, setSel] = useState(select?.options[0]?.value ?? "");
  const [res, setRes] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);

  async function send(commit: boolean) {
    if (!file) return;
    const fd = new FormData();
    fd.set("file", file);
    fd.set("commit", String(commit));
    if (select) fd.set(select.name, sel);
    setBusy(true);
    try {
      const r = await api<Result>("POST", url, fd);
      if (commit) {
        toast.success(`Загружено: ${r.created ?? 0}${r.updated ? `, обновлено: ${r.updated}` : ""}`);
        setOpen(false);
        setRes(null);
        setFile(null);
        router.refresh();
      } else setRes(r);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Не удалось обработать файл");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {trigger ? <span onClick={() => setOpen(true)}>{trigger}</span> : <Button size="sm" variant="outline" onClick={() => setOpen(true)}><FileUp /> Импорт</Button>}
      <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) { setRes(null); setFile(null); } }}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 py-2 sm:grid-cols-2">
            {select && (
              <div className="grid gap-1.5">
                <Label>{select.label}</Label>
                <Select value={sel} onValueChange={(v) => { setSel(v); setRes(null); }}>
                  <SelectTrigger className="w-full"><SelectValue placeholder="Выберите" /></SelectTrigger>
                  <SelectContent>{select.options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            )}
            <div className="grid gap-1.5">
              <Label htmlFor="imp-file">Файл CSV или XLSX</Label>
              <Input id="imp-file" type="file" accept=".csv,.xlsx,.txt" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setRes(null); }} />
            </div>
          </div>
          {res && (
            <div className="space-y-2 rounded-lg border bg-muted/40 p-3 text-sm">
              <div>Строк к загрузке: <b className="num">{res.total}</b>{res.duplicates ? <> · уже загружено ранее: <b className="num">{res.duplicates}</b></> : null}</div>
              {res.errors.length > 0 && (
                <div className="text-xs text-destructive">Пропущено строк с ошибками: {res.errors.length} ({res.errors.slice(0, 5).map((e) => `стр. ${e.line}: ${e.message}`).join("; ")}{res.errors.length > 5 ? "…" : ""})</div>
              )}
              {renderPreview?.(res)}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Отмена</Button>
            {!res ? (
              <Button disabled={!file || busy || (!!select && !sel)} onClick={() => send(false)}>{busy && <Loader2 className="animate-spin" />} Проверить файл</Button>
            ) : (
              <Button disabled={busy || res.total === 0} onClick={() => send(true)}>{busy && <Loader2 className="animate-spin" />} Загрузить</Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
