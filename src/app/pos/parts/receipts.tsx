"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Loader2, RefreshCw, RotateCcw, Search, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Pill, type Tone } from "@/components/kit/page";
import { api, ApiError } from "@/lib/api-client";
import { formatDateTime } from "@/lib/dates";
import { formatRub } from "@/lib/money";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { qtyLabel, type Receipt } from "../lib";

const STATUS: Record<Receipt["status"], [string, Tone]> = {
  FISCALIZED: ["Пробит", "olive"], PENDING: ["Ждёт ККТ", "warning"], FAILED: ["Ошибка ККТ", "danger"], CANCELLED: ["Аннулирован", "neutral"],
};

export function receiptKind(r: Pick<Receipt, "type" | "payKind">): string {
  if (r.payKind === "PREPAYMENT") return "Предоплата";
  if (r.payKind === "SETTLEMENT") return "Расчёт по заказу";
  if (r.payKind === "PREPAY_REFUND") return "Возврат предоплаты";
  return r.type === "REFUND" ? "Возврат" : "Чек";
}

export function ReceiptStatus({ r }: { r: Receipt }) {
  const [label, tone] = STATUS[r.status];
  return <Pill tone={tone}>{label}{r.status === "FISCALIZED" && r.fiscalMode === "emulator" ? " · эмулятор" : ""}</Pill>;
}

export function ReceiptsSheet({ open, onOpenChange, shiftId, outletId, reloadKey, onRefund, onRetry, onCancel }: {
  open: boolean; onOpenChange: (o: boolean) => void; shiftId: string | null; outletId: string | null; reloadKey: number;
  onRefund: (r: Receipt, lines: { lineId: string; qtyMilli: number }[], reason: string) => Promise<boolean>;
  onRetry: (r: Receipt) => Promise<void>;
  onCancel: (r: Receipt, reason: string) => Promise<boolean>;
}) {
  const [list, setList] = useState<Receipt[] | null>(null);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<Receipt | null>(null);
  const [refund, setRefund] = useState<Record<string, number>>({});
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (query = "") => {
    if (!outletId) return;
    try {
      const params = new URLSearchParams(query ? { outletId, q: query } : shiftId ? { shiftId } : { outletId });
      setList(await api<Receipt[]>("GET", `/pos/receipts?${params}`));
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Нет связи с сервером");
    }
  }, [outletId, shiftId]);

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [open, load, reloadKey]);

  async function openReceipt(r: Receipt) {
    setRefund({}); setReason("");
    try { setSel(await api<Receipt>("GET", `/pos/receipts/${r.id}`)); } catch { setSel(r); }
  }

  const refundTotal = sel ? sel.lines.reduce((a, l) => {
    const qn = refund[l.id] ?? 0;
    if (!qn) return a;
    const left = l.qtyMilli - l.refundedQtyMilli;
    return a + (qn === left ? Math.round(l.amountKop * left / l.qtyMilli) : Math.round((l.amountKop * qn) / l.qtyMilli));
  }, 0) : 0;

  return (
    <Sheet open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) setSel(null); }}>
      <SheetContent className="w-full gap-0 p-0 sm:max-w-md">
        <SheetHeader className="border-b">
          <SheetTitle className="flex items-center gap-2">
            {sel && <Button variant="ghost" size="icon-sm" onClick={() => setSel(null)} aria-label="Назад к списку"><ArrowLeft /></Button>}
            {sel ? `${receiptKind(sel)} №${sel.shiftNumber ?? ""}${sel.shiftNumber ? "-" : ""}${sel.number}` : "Чеки"}
          </SheetTitle>
          <SheetDescription>{sel ? formatDateTime(sel.soldAt) : "Текущая смена. Поиск — по номеру чека (смена-чек) или номеру ФД за любые дни."}</SheetDescription>
        </SheetHeader>
        {!sel ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <form className="flex gap-2 border-b p-3" onSubmit={(e) => { e.preventDefault(); void load(q.trim()); }}>
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Например 3-15 или 1024" inputMode="numeric" className="h-10 rounded-xl" />
              <Button type="submit" variant="outline" className="h-10 rounded-xl" aria-label="Найти"><Search /></Button>
            </form>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {list === null ? <div className="p-6 text-center"><Loader2 className="mx-auto animate-spin text-muted-foreground" /></div> : list.length === 0 ? (
                <p className="p-6 text-center text-sm text-muted-foreground">Чеков пока нет.</p>
              ) : list.map((r) => (
                <button key={r.id} type="button" onClick={() => openReceipt(r)} className="flex w-full items-center justify-between gap-3 border-b px-4 py-3 text-left hover:bg-muted/60">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-medium">{receiptKind(r)} №{r.shiftNumber}-{r.number} <ReceiptStatus r={r} /></div>
                    <div className="truncate text-xs text-muted-foreground">{formatDateTime(r.soldAt)} · {r.cashier.name}{r.orderNumber ? ` · заказ №${r.orderNumber}` : ` · ${r.lines.length} поз.`}</div>
                  </div>
                  <span className={cn("num shrink-0 font-semibold", r.type === "REFUND" && "text-destructive", r.status === "CANCELLED" && "text-muted-foreground line-through")}>{r.type === "REFUND" ? "−" : ""}{formatRub(r.totalKop)}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            <div className="mb-3 flex flex-wrap items-center gap-2"><ReceiptStatus r={sel} />{sel.offline && <Pill tone="info">Из офлайна</Pill>}{sel.approvedBy && <Pill>Подтвердил: {sel.approvedBy.name}</Pill>}</div>
            {sel.fiscalError && <p className="mb-3 rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive">{sel.fiscalError}</p>}
            <div className="rounded-xl border">
              {sel.lines.map((l) => {
                const left = l.qtyMilli - l.refundedQtyMilli;
                const canRefund = sel.type === "SALE" && !sel.payKind?.match(/^(PREPAYMENT|SETTLEMENT)$/) && sel.status === "FISCALIZED" && left > 0;
                const qn = refund[l.id] ?? 0;
                return (
                  <div key={l.id} className="border-b px-3 py-2 text-sm last:border-b-0">
                    <div className="flex justify-between gap-2"><span className="min-w-0">{l.name}</span><span className="num shrink-0">{formatRub(l.amountKop)}</span></div>
                    <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span>{qtyLabel(l.qtyMilli, l.isWeighted, l.unit)} × {formatRub(l.priceKop)}{l.discountKop ? ` · скидка ${formatRub(l.discountKop)}` : ""}{l.refundedQtyMilli ? ` · возвращено ${qtyLabel(l.refundedQtyMilli, l.isWeighted, l.unit)}` : ""}</span>
                      {canRefund && (l.isWeighted ? (
                        <Button size="xs" variant={qn ? "default" : "outline"} onClick={() => setRefund({ ...refund, [l.id]: qn ? 0 : left })}>{qn ? "Вернуть ✓" : "Вернуть"}</Button>
                      ) : (
                        <span className="flex items-center gap-1">
                          <Button size="icon-xs" variant="outline" onClick={() => setRefund({ ...refund, [l.id]: Math.max(0, qn - 1000) })} aria-label="Меньше">−</Button>
                          <span className="num w-6 text-center text-foreground">{qn / 1000}</span>
                          <Button size="icon-xs" variant="outline" onClick={() => setRefund({ ...refund, [l.id]: Math.min(left, qn + 1000) })} aria-label="Больше">+</Button>
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })}
              <div className="grid gap-0.5 bg-muted/40 px-3 py-2 text-sm">
                {sel.discountKop > 0 && <div className="flex justify-between text-muted-foreground"><span>Скидка</span><span className="num">−{formatRub(sel.discountKop)}</span></div>}
                <div className="flex justify-between font-semibold"><span>Итого</span><span className="num">{formatRub(sel.totalKop)}</span></div>
                {sel.cashKop > 0 && <div className="flex justify-between text-muted-foreground"><span>Наличными{sel.changeKop ? ` (получено ${formatRub(sel.tenderedKop)}, сдача ${formatRub(sel.changeKop)})` : ""}</span><span className="num">{formatRub(sel.cashKop)}</span></div>}
                {sel.cardKop - (sel.sbpKop ?? 0) > 0 && <div className="flex justify-between text-muted-foreground"><span>{sel.type === "REFUND" ? "На карту" : "Картой"}</span><span className="num">{formatRub(sel.cardKop - (sel.sbpKop ?? 0))}</span></div>}
                {(sel.sbpKop ?? 0) > 0 && <div className="flex justify-between text-muted-foreground"><span>{sel.type === "REFUND" ? "По СБП" : "СБП"}</span><span className="num">{formatRub(sel.sbpKop ?? 0)}</span></div>}
              </div>
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
              <dt className="text-muted-foreground">Кассир</dt><dd>{sel.cashier.name}</dd>
              <dt className="text-muted-foreground">ФД / ФП</dt><dd className="num">{sel.fiscalDocNumber ?? "—"} / {sel.fiscalSign ?? "—"}</dd>
              <dt className="text-muted-foreground">ФН</dt><dd className="num">{sel.fnNumber ?? "—"}</dd>
              {sel.orderNumber && <><dt className="text-muted-foreground">Заказ</dt><dd>№{sel.orderNumber}</dd></>}
              {sel.payKind === "PREPAYMENT" && <><dt className="text-muted-foreground">Расчёт</dt><dd>{sel.prepayMethod === "fullPrepayment" ? "Предоплата 100%" : sel.prepayMethod === "advance" ? "Аванс" : "Предоплата (частичная)"} · не выручка</dd></>}
              {sel.payKind === "SETTLEMENT" && <><dt className="text-muted-foreground">Зачтено аванса</dt><dd className="num">{formatRub(sel.prepaidOffsetKop ?? 0)}</dd></>}
              {sel.customerContact && <><dt className="text-muted-foreground">Эл. чек</dt><dd>{sel.customerContact}</dd></>}
              {sel.cancelReason && <><dt className="text-muted-foreground">Причина</dt><dd>{sel.cancelReason}</dd></>}
            </dl>
            {!!sel.payments?.length && (
              <div className="mt-3 grid gap-1.5 rounded-xl border p-3 text-xs">
                <div className="text-sm font-medium">Платежи по чеку</div>
                {sel.payments.map((p) => (
                  <div key={p.id} className="grid gap-0.5 border-t pt-1.5 first:border-t-0 first:pt-0">
                    <div className="flex items-center justify-between gap-2">
                      <span>{p.kind === "REFUND" ? "Возврат" : "Оплата"} · {p.channel === "SBP" ? "СБП" : "карта"} · {p.providerTitle}{p.emulated ? " (эмулятор)" : ""}{p.manual ? " · вручную" : ""}</span>
                      <span className="num shrink-0">{formatRub(p.amountKop)}</span>
                    </div>
                    <div className="text-muted-foreground">{p.status === "APPROVED" ? "одобрено" : p.status}{p.rrn ? ` · RRN ${p.rrn}` : ""}{p.authCode ? ` · код ${p.authCode}` : ""}{p.maskedPan ? ` · ${p.maskedPan}` : ""}</div>
                    {p.slipText && <details><summary className="cursor-pointer text-muted-foreground">Слип</summary><pre className="mt-1 overflow-auto rounded-lg bg-muted p-2 font-mono whitespace-pre-wrap">{p.slipText}</pre></details>}
                  </div>
                ))}
              </div>
            )}
            {(sel.status === "PENDING" || sel.status === "FAILED") && (
              <div className="mt-4 grid gap-2">
                <Button className="h-11 rounded-xl" disabled={busy} onClick={async () => { setBusy(true); try { await onRetry(sel); setSel(null); void load(); } finally { setBusy(false); } }}><RefreshCw /> Повторить пробитие</Button>
                {sel.payKind !== "SETTLEMENT" && sel.payKind !== "PREPAY_REFUND" && <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Причина аннулирования" className="h-10 rounded-xl" />}
                {sel.payKind !== "SETTLEMENT" && sel.payKind !== "PREPAY_REFUND" && <Button variant="destructive" className="h-11 rounded-xl" disabled={busy || reason.trim().length < 3} onClick={async () => { setBusy(true); try { if (await onCancel(sel, reason.trim())) { setSel(null); void load(); } } finally { setBusy(false); } }}><XCircle /> Аннулировать чек</Button>}
              </div>
            )}
            {sel.type === "SALE" && (sel.payKind ?? "SALE") === "SALE" && sel.status === "FISCALIZED" && sel.lines.some((l) => l.qtyMilli > l.refundedQtyMilli) && (
              <div className="mt-4 grid gap-2">
                <div className="flex gap-2">
                  <Button variant="outline" className="h-10 flex-1 rounded-xl" onClick={() => setRefund(Object.fromEntries(sel.lines.map((l) => [l.id, l.qtyMilli - l.refundedQtyMilli])))}>Выбрать всё</Button>
                </div>
                <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Причина возврата (необязательно)" className="h-10 rounded-xl" />
                <Button variant="destructive" className="h-12 rounded-xl text-base" disabled={busy || refundTotal <= 0} onClick={async () => {
                  setBusy(true);
                  try {
                    const lines = Object.entries(refund).filter(([, v]) => v > 0).map(([lineId, qtyMilli]) => ({ lineId, qtyMilli }));
                    if (await onRefund(sel, lines, reason.trim())) { setSel(null); void load(); }
                  } finally { setBusy(false); }
                }}><RotateCcw /> Оформить возврат {refundTotal > 0 && formatRub(refundTotal)}</Button>
                <p className="text-xs text-muted-foreground">Возврат подтверждает управляющий PIN-кодом. Деньги возвращаются тем же способом: сначала на карту, затем по СБП (через банк, до чека возврата), остальное наличными.</p>
              </div>
            )}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
