"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeft, Check, FileDown, Printer, Save, Trash2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PageHeader, Pill, Section } from "@/components/kit/page";
import { useConfirm } from "@/components/kit/confirm";
import { LinesEditor, newLine, parseQty, type EditLine, type LineOption } from "@/components/kit/lines-editor";
import { api } from "@/lib/api-client";
import { formatDate } from "@/lib/dates";
import { formatRub, kopToInput, parseRubles } from "@/lib/money";
import { WRITE_OFF_REASON_LABELS, WRITE_OFF_STATUS_LABELS, formatQty, options } from "@/lib/labels";

interface Line {
  id: string; itemId: string; qtyMilli: number; unitCostKop: number; amountKop: number; comment: string | null; unit: string;
  item: { id: string; name: string; unit: string; sku?: string | null };
}
interface Warning { itemId: string; name: string; needLabel: string; haveLabel: string }
interface Act {
  id: string; number: number; date: string; reason: keyof typeof WRITE_OFF_REASON_LABELS;
  status: keyof typeof WRITE_OFF_STATUS_LABELS; comment: string | null; cancelReason: string | null; totalCostKop: number;
  warehouseId: string; warehouse: { name: string }; outlet?: { name: string } | null;
  createdBy?: { name: string } | null; postedBy?: { name: string } | null; cancelledBy?: { name: string } | null;
  postedAt?: string | null; cancelledAt?: string | null;
  lines: Line[]; warnings: Warning[];
}

const TONE = { DRAFT: "warning", POSTED: "olive", CANCELLED: "neutral" } as const;

function toLines(act: Act): EditLine[] {
  return act.lines.map((l) => newLine({ ref: l.itemId, name: l.item.name, qty: String(l.qtyMilli / 1000).replace(".", ","), price: kopToInput(l.unitCostKop) }));
}

export function WriteOffActView({ act, warehouses, items, canEdit, canPost, canCreate }: { act: Act; warehouses: { value: string; label: string }[]; items: LineOption[]; canEdit: boolean; canPost: boolean; canCreate: boolean }) {
  const router = useRouter();
  const confirm = useConfirm();
  const draft = act.status === "DRAFT" && canEdit;
  const [warehouseId, setWarehouseId] = useState(act.warehouseId);
  const [date, setDate] = useState(act.date);
  const [reason, setReason] = useState(act.reason);
  const [comment, setComment] = useState(act.comment ?? "");
  const [lines, setLines] = useState<EditLine[]>(() => toLines(act));
  const [busy, setBusy] = useState(false);

  function payload() {
    const parsed = [];
    for (const l of lines) {
      const qty = parseQty(l.qty);
      const price = parseRubles(l.price || "0");
      if (!l.ref) throw new Error("Выберите позицию в каждой строке");
      if (!qty) throw new Error("Укажите количество больше нуля");
      if (price === null) throw new Error("Укажите себестоимость");
      parsed.push({ itemId: l.ref, qtyMilli: qty, unitCostKop: price, comment: null });
    }
    if (!parsed.length) throw new Error("Добавьте хотя бы одну позицию");
    return { warehouseId, date, reason, comment: comment || null, lines: parsed };
  }

  async function save(silent = false) {
    setBusy(true);
    try {
      const r = await api<{ warnings?: Warning[] }>("PATCH", `/write-off-acts/${act.id}`, payload());
      if (r.warnings?.length) toast.warning(`Сохранено, но остатка не хватает: ${r.warnings.map((w) => `«${w.name}» (нужно ${w.needLabel}, есть ${w.haveLabel})`).join("; ")}`);
      else if (!silent) toast.success("Черновик сохранён");
      return true;
    } catch (e) { toast.error(e instanceof Error ? e.message : "Ошибка"); return false; }
    finally { setBusy(false); }
  }

  return (
    <>
      <Link href="/warehouse/write-offs" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> Акты списания</Link>
      <PageHeader
        title={`Акт списания №${act.number}`}
        description={`${act.warehouse.name}${act.outlet ? ` · ${act.outlet.name}` : ""} · ${WRITE_OFF_REASON_LABELS[act.reason]}`}
        eyebrow={<Pill tone={TONE[act.status]}>{WRITE_OFF_STATUS_LABELS[act.status]}</Pill>}
        actions={(
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" asChild><a href={`/api/v1/write-off-acts/${act.id}/export?format=xlsx`}><FileDown /> Excel</a></Button>
            <Button size="sm" variant="outline" asChild><Link href={`/warehouse/write-offs/${act.id}/print`} target="_blank"><Printer /> Печать</Link></Button>
            {draft && (
              <>
                {canCreate && <Button size="sm" variant="outline" onClick={async () => {
                  if (!(await confirm({ title: "Удалить черновик?", confirmLabel: "Удалить", destructive: true }))) return;
                  await api("DELETE", `/write-off-acts/${act.id}`); router.push("/warehouse/write-offs");
                }}><Trash2 /> Удалить</Button>}
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void save()}><Save /> Сохранить</Button>
                {canPost && <Button size="sm" disabled={busy} onClick={async () => {
                  if (!(await confirm({ title: "Провести акт списания?", description: "Остатки будут списаны, сумма попадёт в расходы «Списания». Если остатка не хватит, проведение будет отклонено.", confirmLabel: "Провести" }))) return;
                  if (!(await save(true))) return;
                  setBusy(true);
                  try { await api("POST", `/write-off-acts/${act.id}/post`); toast.success("Акт проведён, остатки списаны"); router.refresh(); }
                  catch (e) { toast.error(e instanceof Error ? e.message : "Ошибка"); }
                  finally { setBusy(false); }
                }}><Check /> Провести</Button>}
              </>
            )}
            {act.status === "POSTED" && canPost && (
              <Button size="sm" variant="outline" disabled={busy} onClick={async () => {
                if (!(await confirm({ title: "Отменить акт?", description: "Остатки вернутся на склад, расход в финансах будет отменён.", confirmLabel: "Отменить акт", destructive: true }))) return;
                const reason = window.prompt("Причина отмены (необязательно)") ?? undefined;
                setBusy(true);
                try { await api("POST", `/write-off-acts/${act.id}/cancel`, { reason: reason || null }); toast.success("Акт отменён, остатки возвращены"); router.refresh(); }
                catch (e) { toast.error(e instanceof Error ? e.message : "Ошибка"); }
                finally { setBusy(false); }
              }}><Undo2 /> Отменить проведение</Button>
            )}
          </div>
        )}
      />

      {act.warnings?.length > 0 && (
        <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
          Недостаточно на складе: {act.warnings.map((w) => `«${w.name}» — нужно ${w.needLabel}, есть ${w.haveLabel}`).join("; ")}. Провести акт можно после исправления количества.
        </div>
      )}

      <Section>
        <div className="grid grid-cols-1 gap-3 p-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,1.1fr)_minmax(10rem,0.8fr)_minmax(0,1.5fr)_auto]">
          <label className="grid min-w-0 gap-1 text-sm">
            <span className="text-muted-foreground">Склад</span>
            {draft ? (
              <Select value={warehouseId} onValueChange={setWarehouseId}><SelectTrigger className="w-full min-w-0 max-w-full"><SelectValue /></SelectTrigger><SelectContent>{warehouses.map((w) => <SelectItem key={w.value} value={w.value}>{w.label}</SelectItem>)}</SelectContent></Select>
            ) : <div className="py-2">{act.warehouse.name}</div>}
          </label>
          <label className="grid min-w-0 gap-1 text-sm">
            <span className="text-muted-foreground">Дата</span>
            {draft ? <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /> : <div className="num py-2">{formatDate(act.date)}</div>}
          </label>
          <label className="grid min-w-0 gap-1 text-sm sm:col-span-2 xl:col-span-1">
            <span className="text-muted-foreground">Причина</span>
            {draft ? (
              <Select value={reason} onValueChange={(v) => setReason(v as Act["reason"])}><SelectTrigger className="w-full min-w-0 max-w-full"><SelectValue /></SelectTrigger><SelectContent>{options(WRITE_OFF_REASON_LABELS).map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent></Select>
            ) : <div className="py-2 break-words">{WRITE_OFF_REASON_LABELS[act.reason]}</div>}
          </label>
          <div className="grid min-w-0 gap-1 text-sm sm:col-span-2 xl:col-span-1">
            <span className="text-muted-foreground">Сумма</span>
            <div className="num py-2 font-medium whitespace-nowrap">{formatRub(act.totalCostKop)}</div>
          </div>
          <label className="grid min-w-0 gap-1 text-sm sm:col-span-2 xl:col-span-full">
            <span className="text-muted-foreground">Комментарий</span>
            {draft ? <Textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={2} /> : <div className="py-2">{act.comment || "—"}</div>}
          </label>
        </div>
        <div className="border-t px-3 py-2 text-xs text-muted-foreground">
          {act.createdBy ? `Составил: ${act.createdBy.name}. ` : ""}
          {act.postedBy ? `Утвердил: ${act.postedBy.name}. ` : ""}
          {act.cancelledBy ? `Отменил: ${act.cancelledBy.name}${act.cancelReason ? ` (${act.cancelReason})` : ""}.` : ""}
        </div>
      </Section>

      <Section className="mt-4">
        {draft ? (
          <div className="p-3"><LinesEditor lines={lines} onChange={setLines} options={items} priceLabel="Себест. за ед." /></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground"><tr className="border-b">
                <th className="px-3 py-2 text-left font-medium">Позиция</th>
                <th className="px-3 py-2 text-right font-medium">Кол-во</th>
                <th className="px-3 py-2 text-right font-medium">Цена</th>
                <th className="px-3 py-2 text-right font-medium">Сумма</th>
              </tr></thead>
              <tbody>
                {act.lines.map((l) => (
                  <tr key={l.id} className="border-b last:border-0">
                    <td className="px-3 py-2">{l.item.name}{l.item.sku ? <span className="block text-xs text-muted-foreground">{l.item.sku}</span> : null}</td>
                    <td className="num px-3 py-2 text-right">{formatQty(l.qtyMilli, l.item.unit)}</td>
                    <td className="num px-3 py-2 text-right">{formatRub(l.unitCostKop)}</td>
                    <td className="num px-3 py-2 text-right">{formatRub(l.amountKop)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </>
  );
}
