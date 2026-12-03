"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Section } from "@/components/kit/page";
import { LinesEditor, lineAmount, newLine, parseQty, type EditLine } from "@/components/kit/lines-editor";
import { api, ApiError } from "@/lib/api-client";
import { formatRub, kopToInput, parseRubles } from "@/lib/money";
import { options, DELIVERY_CARRIER_LABELS, ORDER_SOURCE_LABELS } from "@/lib/labels";

type Opt = { value: string; label: string };
export interface OrderOpts {
  entities: Opt[]; outlets: Opt[]; customers: Opt[]; products: (Opt & { priceKop: number | null; unit: string })[];
  zones: (Opt & { priceKop: number; minOrderKop: number | null; freeFromKop?: number | null })[];
}
export interface OrderInitial {
  id?: string; legalEntityId?: string; outletId?: string | null; customerId?: string | null; source?: string; paymentStatus?: string; dueAt?: string | null;
  isDelivery?: boolean; address?: string | null; zoneId?: string | null; deliveryFeeKop?: number; discountKop?: number; promoCode?: { code: string } | null; comment?: string | null;
  delivery?: { carrier?: string; cashToCollectKop?: number } | null;
  lines?: { productId: string | null; name: string; qtyMilli: number; priceKop: number }[];
}

const toLocal = (iso?: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

function Pick({ label, value, onChange, opts, empty }: { label: string; value: string; onChange: (v: string) => void; opts: Opt[]; empty?: string }) {
  return (
    <div className="grid gap-1.5">
      <Label>{label}</Label>
      <Select value={value || (empty ? "__none" : "")} onValueChange={(v) => onChange(v === "__none" ? "" : v)}>
        <SelectTrigger className="w-full"><SelectValue placeholder="Выберите" /></SelectTrigger>
        <SelectContent>{empty && <SelectItem value="__none">{empty}</SelectItem>}{opts.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
      </Select>
    </div>
  );
}

export function OrderForm({ initial, opts, onDone }: { initial: OrderInitial; opts: OrderOpts; onDone?: () => void }) {
  const router = useRouter();
  const [f, setF] = useState({
    legalEntityId: initial.legalEntityId ?? opts.entities[0]?.value ?? "", outletId: initial.outletId ?? opts.outlets[0]?.value ?? "", customerId: initial.customerId ?? "",
    source: initial.source ?? "PHONE", paymentStatus: initial.paymentStatus ?? "UNPAID", dueAt: toLocal(initial.dueAt), isDelivery: initial.isDelivery ?? false,
    address: initial.address ?? "", zoneId: initial.zoneId ?? "", fee: initial.deliveryFeeKop ? kopToInput(initial.deliveryFeeKop) : "",
    carrier: initial.delivery?.carrier ?? "OWN", cash: initial.delivery?.cashToCollectKop ? kopToInput(initial.delivery.cashToCollectKop) : "",
    discount: initial.discountKop && !initial.promoCode ? kopToInput(initial.discountKop) : "", promo: initial.promoCode?.code ?? "", comment: initial.comment ?? "",
  });
  const [lines, setLines] = useState<EditLine[]>(() =>
    initial.lines?.length ? initial.lines.map((l) => newLine({ ref: l.productId ?? "", name: l.name, qty: String(l.qtyMilli / 1000).replace(".", ","), price: kopToInput(l.priceKop) })) : [newLine()],
  );
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (p: Partial<typeof f>) => setF((s) => ({ ...s, ...p }));
  const subtotal = lines.reduce((s, l) => s + lineAmount(l), 0);
  const zone = opts.zones.find((z) => z.value === f.zoneId);
  const disc = f.promo ? null : parseRubles(f.discount || "0") ?? 0;
  // Бесплатная доставка от суммы, заданной в зоне.
  const freeDelivery = !!zone && zone.freeFromKop != null && zone.freeFromKop > 0 && subtotal - (disc ?? 0) >= zone.freeFromKop;
  const fee = f.isDelivery ? (f.fee ? parseRubles(f.fee) ?? 0 : freeDelivery ? 0 : zone?.priceKop ?? 0) : 0;

  async function submit() {
    setErr(null);
    const out = [];
    for (const l of lines) {
      const q = parseQty(l.qty);
      const p = parseRubles(l.price || "0");
      const name = l.ref ? opts.products.find((x) => x.value === l.ref)?.label ?? l.name : l.name.trim();
      if (!name || !q || p === null || p < 0) { setErr("Проверьте позиции: название, количество и цена"); return; }
      out.push({ productId: l.ref || null, name, qtyMilli: q, priceKop: p });
    }
    const body = {
      legalEntityId: f.legalEntityId, outletId: f.outletId || null, customerId: f.customerId || null, source: f.source, paymentStatus: f.paymentStatus,
      dueAt: f.dueAt ? new Date(f.dueAt).toISOString() : null, isDelivery: f.isDelivery, address: f.address || null, zoneId: f.zoneId || null,
      deliveryFeeKop: f.fee ? parseRubles(f.fee) ?? 0 : 0, discountKop: disc ?? 0, promoCode: f.promo || null, comment: f.comment || null, lines: out,
      carrier: f.isDelivery ? f.carrier : undefined, cashToCollectKop: f.isDelivery ? parseRubles(f.cash || "0") ?? 0 : 0,
    };
    setBusy(true);
    try {
      if (initial.id) { await api("PATCH", `/orders/${initial.id}`, body); toast.success("Заказ сохранён"); onDone?.(); router.refresh(); }
      else { const o = await api<{ id: string }>("POST", "/orders", body); toast.success("Заказ создан"); router.push(`/orders/${o.id}`); }
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Не удалось сохранить");
    } finally { setBusy(false); }
  }

  return (
    <Section padded>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {opts.entities.length > 1 && <Pick label="Юрлицо" value={f.legalEntityId} onChange={(v) => set({ legalEntityId: v })} opts={opts.entities} />}
        <Pick label="Точка выдачи / производства" value={f.outletId} onChange={(v) => set({ outletId: v })} opts={opts.outlets} empty="Не указана" />
        <Pick label="Клиент" value={f.customerId} onChange={(v) => set({ customerId: v })} opts={opts.customers} empty="Без карточки клиента" />
        <Pick label="Источник" value={f.source} onChange={(v) => set({ source: v })} opts={options(ORDER_SOURCE_LABELS)} />
        {!initial.id && <Pick label="Оплата" value={f.paymentStatus} onChange={(v) => set({ paymentStatus: v })} opts={[{ value: "UNPAID", label: "Не оплачен (предоплата — на кассе)" }, { value: "PAID", label: "Оплачен вне кассы (сайт, перевод)" }]} />}
        <div className="grid gap-1.5"><Label htmlFor="o-due">К какому времени</Label><Input id="o-due" type="datetime-local" value={f.dueAt} onChange={(e) => set({ dueAt: e.target.value })} /></div>
        <div className="sm:col-span-2 lg:col-span-3"><Label className="mb-2 block">Позиции</Label><LinesEditor lines={lines} onChange={setLines} options={opts.products} allowFree priceLabel="Цена" /></div>
        <label className="flex items-center gap-2 text-sm sm:col-span-2 lg:col-span-3"><Checkbox checked={f.isDelivery} onCheckedChange={(v) => set({ isDelivery: !!v })} /> Доставка</label>
        {f.isDelivery && (
          <>
            <div className="grid gap-1.5 sm:col-span-2"><Label htmlFor="o-addr">Адрес</Label><Input id="o-addr" value={f.address} onChange={(e) => set({ address: e.target.value })} /></div>
            <Pick label="Зона" value={f.zoneId} onChange={(v) => set({ zoneId: v })} opts={opts.zones} empty="Без зоны" />
            <div className="grid gap-1.5"><Label htmlFor="o-fee">Стоимость доставки, ₽</Label><Input id="o-fee" className="num" inputMode="decimal" placeholder={zone ? kopToInput(zone.priceKop) : ""} value={f.fee} onChange={(e) => set({ fee: e.target.value })} /></div>
            <Pick label="Кто везёт" value={f.carrier} onChange={(v) => set({ carrier: v })} opts={options(DELIVERY_CARRIER_LABELS)} />
            <div className="grid gap-1.5"><Label htmlFor="o-cash">Наложенный платёж, ₽</Label><Input id="o-cash" className="num" inputMode="decimal" value={f.cash} onChange={(e) => set({ cash: e.target.value })} /></div>
          </>
        )}
        <div className="grid gap-1.5"><Label htmlFor="o-promo">Промокод</Label><Input id="o-promo" value={f.promo} onChange={(e) => set({ promo: e.target.value.toUpperCase() })} /></div>
        <div className="grid gap-1.5"><Label htmlFor="o-disc">Скидка вручную, ₽</Label><Input id="o-disc" className="num" inputMode="decimal" disabled={!!f.promo} value={f.discount} onChange={(e) => set({ discount: e.target.value })} /></div>
        <div className="grid gap-1.5 sm:col-span-2 lg:col-span-3"><Label htmlFor="o-c">Комментарий</Label><Textarea id="o-c" rows={2} value={f.comment} onChange={(e) => set({ comment: e.target.value })} /></div>
      </div>
      {err && <p className="mt-3 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{err}</p>}
      <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
        <span className="mr-auto text-sm text-muted-foreground">Товары {formatRub(subtotal)}{fee ? ` + доставка ${formatRub(fee)}` : freeDelivery && f.isDelivery && !f.fee ? " + доставка бесплатно" : ""}{disc ? ` − скидка ${formatRub(disc)}` : f.promo ? " − скидка по промокоду" : ""} = <b className="num text-foreground">{formatRub(Math.max(0, subtotal - (disc ?? 0)) + fee)}</b></span>
        {onDone && <Button variant="outline" onClick={onDone}>Отмена</Button>}
        <Button disabled={busy} onClick={submit}>{busy && <Loader2 className="animate-spin" />} {initial.id ? "Сохранить" : "Создать заказ"}</Button>
      </div>
    </Section>
  );
}
