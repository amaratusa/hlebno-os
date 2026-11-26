"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Section } from "@/components/kit/page";
import { LinesEditor, newLine, parseQty, type EditLine, type LineOption } from "@/components/kit/lines-editor";
import { api, ApiError } from "@/lib/api-client";
import { kopToInput, parseRubles } from "@/lib/money";
import { todayMsk } from "@/lib/dates";

type Opt = { value: string; label: string };
export interface PoInitial {
  id?: string; legalEntityId?: string; supplierId?: string; warehouseId?: string; date?: string; expectedDate?: string | null; comment?: string | null;
  lines?: { itemId: string; qtyMilli: number; priceKop: number }[];
}

function Pick({ label, value, onChange, opts, error }: { label: string; value: string; onChange: (v: string) => void; opts: Opt[]; error?: string }) {
  return (
    <div className="grid gap-1.5">
      <Label>{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger className="w-full" aria-invalid={!!error}><SelectValue placeholder="Выберите" /></SelectTrigger>
        <SelectContent>{opts.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
      </Select>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

export function PurchaseOrderForm({ initial, entities, suppliers, warehouses, items, onDone }: {
  initial: PoInitial; entities: Opt[]; suppliers: Opt[]; warehouses: (Opt & { legalEntityId: string })[]; items: LineOption[]; onDone?: () => void;
}) {
  const router = useRouter();
  const [entity, setEntity] = useState(initial.legalEntityId ?? entities[0]?.value ?? "");
  const [supplier, setSupplier] = useState(initial.supplierId ?? "");
  const [wh, setWh] = useState(initial.warehouseId ?? warehouses.find((w) => w.legalEntityId === (initial.legalEntityId ?? entities[0]?.value))?.value ?? "");
  const [date, setDate] = useState(initial.date ?? todayMsk());
  const [expected, setExpected] = useState(initial.expectedDate ?? "");
  const [comment, setComment] = useState(initial.comment ?? "");
  const [lines, setLines] = useState<EditLine[]>(() =>
    initial.lines?.length ? initial.lines.map((l) => newLine({ ref: l.itemId, qty: String(l.qtyMilli / 1000).replace(".", ","), price: kopToInput(l.priceKop) })) : [newLine()],
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const whOpts = warehouses.filter((w) => w.legalEntityId === entity);

  async function submit() {
    const errs: Record<string, string> = {};
    if (!supplier) errs.supplierId = "Выберите поставщика";
    if (!wh) errs.warehouseId = "Выберите склад";
    const out = [];
    for (const l of lines) {
      const q = parseQty(l.qty);
      const p = parseRubles(l.price || "0");
      if (!l.ref) { errs.lines = "В каждой строке выберите позицию"; continue; }
      if (!q) { errs.lines = "Количество должно быть больше нуля"; continue; }
      if (p === null || p < 0) { errs.lines = "Некорректная цена"; continue; }
      out.push({ itemId: l.ref, qtyMilli: q, priceKop: p });
    }
    if (!out.length) errs.lines = errs.lines ?? "Добавьте хотя бы одну позицию";
    setErrors(errs);
    if (Object.keys(errs).length) return;
    const body = { legalEntityId: entity, supplierId: supplier, warehouseId: wh, date, expectedDate: expected || null, comment: comment || null, lines: out };
    setBusy(true);
    try {
      if (initial.id) {
        await api("PATCH", `/purchase-orders/${initial.id}`, body);
        toast.success("Заявка сохранена");
        onDone?.();
        router.refresh();
      } else {
        const o = await api<{ id: string }>("POST", "/purchase-orders", body);
        toast.success("Черновик заявки создан");
        router.push(`/purchasing/${o.id}`);
      }
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Не удалось сохранить");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section padded>
      <div className="grid gap-4 sm:grid-cols-2">
        {entities.length > 1 && <Pick label="Юрлицо" value={entity} onChange={(v) => { setEntity(v); setWh(warehouses.find((w) => w.legalEntityId === v)?.value ?? ""); }} opts={entities} />}
        <Pick label="Поставщик" value={supplier} onChange={setSupplier} opts={suppliers} error={errors.supplierId} />
        <Pick label="Склад приёмки" value={wh} onChange={setWh} opts={whOpts} error={errors.warehouseId} />
        <div className="grid gap-1.5"><Label htmlFor="po-date">Дата заявки</Label><Input id="po-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
        <div className="grid gap-1.5"><Label htmlFor="po-exp">Ожидаемая поставка</Label><Input id="po-exp" type="date" value={expected} onChange={(e) => setExpected(e.target.value)} /></div>
        <div className="grid gap-1.5 sm:col-span-2"><Label htmlFor="po-c">Комментарий</Label><Textarea id="po-c" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} /></div>
        <div className="sm:col-span-2"><Label className="mb-2 block">Позиции</Label>
          <LinesEditor lines={lines} onChange={setLines} options={items} priceLabel="Цена за ед." />
          {errors.lines && <p className="mt-1 text-xs text-destructive">{errors.lines}</p>}
        </div>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        {onDone && <Button variant="outline" onClick={onDone}>Отмена</Button>}
        <Button disabled={busy} onClick={submit}>{busy && <Loader2 className="animate-spin" />} {initial.id ? "Сохранить" : "Создать черновик"}</Button>
      </div>
    </Section>
  );
}
