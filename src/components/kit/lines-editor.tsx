"use client";

import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatRub, kopToInput, parseRubles } from "@/lib/money";

export interface LineOption { value: string; label: string; unit?: string; priceKop?: number | null }
export interface EditLine { key: string; ref: string; name: string; qty: string; price: string; extra?: string }

let seq = 0;
export const newLine = (l: Partial<EditLine> = {}): EditLine => ({ key: `l${++seq}`, ref: "", name: "", qty: "1", price: "", ...l });

export function parseQty(s: string): number | null {
  const n = Number(s.replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) : null;
}

export function lineAmount(l: EditLine): number {
  const q = parseQty(l.qty);
  const p = parseRubles(l.price || "0");
  return q && p !== null ? Math.round((q * p) / 1000) : 0;
}

/**
 * Редактор строк документа (заявка, заказ, чек): позиция из справочника или свободное название,
 * количество (дробное) и цена за единицу.
 */
export interface LineFieldErrors { ref?: string; qty?: string; price?: string }

export function LinesEditor({ lines, onChange, options, allowFree, priceLabel = "Цена за ед.", qtyLabel = "Кол-во", extra, errors, formError, addButtonId }: {
  lines: EditLine[];
  onChange: (l: EditLine[]) => void;
  options: LineOption[];
  allowFree?: boolean;
  priceLabel?: string;
  qtyLabel?: string;
  extra?: { label: string; options: { value: string; label: string }[] };
  errors?: Record<string, LineFieldErrors>;
  formError?: string | null;
  addButtonId?: string;
}) {
  const set = (key: string, patch: Partial<EditLine>) => onChange(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const total = lines.reduce((s, l) => s + lineAmount(l), 0);
  return (
    <div className="space-y-2 sm:col-span-2">
      {formError && <p id={addButtonId ? `${addButtonId}-err` : undefined} role="alert" className="text-xs text-destructive">{formError}</p>}
      {lines.map((l) => {
        const opt = options.find((o) => o.value === l.ref);
        const err = errors?.[l.key];
        return (
          <div key={l.key} className="grid grid-cols-[1fr_auto] gap-2 rounded-lg border p-2 sm:grid-cols-[minmax(0,1fr)_90px_110px_auto] sm:items-start sm:border-0 sm:p-0">
            <div className="col-span-2 grid gap-1 sm:col-span-1">
              <Select
                value={l.ref || (allowFree ? "__free" : "")}
                onValueChange={(v) => {
                  if (v === "__free") return set(l.key, { ref: "", name: l.name });
                  const o = options.find((x) => x.value === v);
                  set(l.key, { ref: v, name: o?.label ?? "", price: l.price || (o?.priceKop != null ? kopToInput(o.priceKop) : "") });
                }}
              >
                <SelectTrigger id={`line-${l.key}-ref`} aria-invalid={!!err?.ref || undefined} aria-describedby={err?.ref ? `line-${l.key}-ref-err` : undefined} className="w-full" aria-label="Позиция"><SelectValue placeholder="Выберите позицию" /></SelectTrigger>
                <SelectContent>
                  {allowFree && <SelectItem value="__free">— другое (ввести название) —</SelectItem>}
                  {options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                </SelectContent>
              </Select>
              {err?.ref && <p id={`line-${l.key}-ref-err`} className="text-xs text-destructive">{err.ref}</p>}
              {allowFree && !l.ref && <Input value={l.name} onChange={(e) => set(l.key, { name: e.target.value })} placeholder="Название позиции" aria-label="Название" />}
              {extra && (
                <Select value={l.extra ?? extra.options[0]?.value} onValueChange={(v) => set(l.key, { extra: v })}>
                  <SelectTrigger className="h-8 w-full text-xs" aria-label={extra.label}><SelectValue /></SelectTrigger>
                  <SelectContent>{extra.options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
                </Select>
              )}
            </div>
            <div className="grid gap-1">
              <div className="relative">
                <Input id={`line-${l.key}-qty`} className="num pr-9" inputMode="decimal" value={l.qty} onChange={(e) => set(l.key, { qty: e.target.value })} aria-invalid={!!err?.qty || undefined} aria-describedby={err?.qty ? `line-${l.key}-qty-err` : undefined} aria-label={qtyLabel} placeholder={qtyLabel} />
                <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-[11px] text-muted-foreground">{opt?.unit ?? ""}</span>
              </div>
              {err?.qty && <p id={`line-${l.key}-qty-err`} className="text-xs text-destructive">{err.qty}</p>}
            </div>
            <div className="grid gap-1">
              <div className="relative">
                <Input id={`line-${l.key}-price`} className="num pr-6" inputMode="decimal" value={l.price} onChange={(e) => set(l.key, { price: e.target.value })} aria-invalid={!!err?.price || undefined} aria-describedby={err?.price ? `line-${l.key}-price-err` : undefined} aria-label={priceLabel} placeholder={priceLabel} />
                <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-xs text-muted-foreground">₽</span>
              </div>
              {err?.price && <p id={`line-${l.key}-price-err`} className="text-xs text-destructive">{err.price}</p>}
            </div>
            <Button type="button" variant="ghost" size="icon" onClick={() => onChange(lines.filter((x) => x.key !== l.key))} aria-label="Удалить строку"><Trash2 /></Button>
          </div>
        );
      })}
      <div className="flex items-center justify-between gap-2">
        <Button id={addButtonId} type="button" size="sm" variant="outline" onClick={() => onChange([...lines, newLine()])}><Plus /> Строка</Button>
        <div className="text-sm">Итого: <b className="num">{formatRub(total)}</b></div>
      </div>
    </div>
  );
}
