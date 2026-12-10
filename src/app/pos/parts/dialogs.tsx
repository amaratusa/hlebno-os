"use client";

import { useState } from "react";
import Link from "next/link";
import { KeyRound, Loader2, Lock, Scale, SlidersHorizontal, Trash2, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { formatRub } from "@/lib/money";
import { formatQtyHuman } from "@/lib/labels";
import { lineGross } from "@/lib/pos/calc";
import type { ScaleAdapter } from "@/lib/pos/devices";
import { cn } from "@/lib/utils";
import { Numpad, inputToKop, kopToStr } from "./numpad";
import type { Cashier, CartLine, ConsumptionRow, PosGate, PosProduct, Shift, ShiftTotals } from "../lib";
import { qtyLabel } from "../lib";

export function BigButton({ className, ...p }: React.ComponentProps<typeof Button>) {
  return <Button {...p} className={cn("h-12 rounded-xl text-base", className)} />;
}

function Display({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "olive" | "danger" }) {
  return (
    <div className="rounded-xl border bg-muted/40 px-4 py-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={cn("num mt-0.5 text-3xl font-semibold tracking-tight", tone === "olive" && "text-olive", tone === "danger" && "text-destructive")}>{value}</div>
      {hint && <div className="mt-0.5 text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}

/** Ввод веса: вручную или с весов. */
export function WeightDialog({ product, scale, onClose, onConfirm, initialGrams }: { product: PosProduct | null; scale: ScaleAdapter; onClose: () => void; onConfirm: (grams: number) => void; initialGrams?: number }) {
  const [v, setV] = useState(initialGrams ? String(initialGrams) : "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const grams = Number(v || "0");
  async function read() {
    setBusy(true); setErr(null);
    try {
      const r = await scale.read();
      if (!r.stable) setErr("Вес не стабилен — подождите и повторите");
      setV(String(r.grams));
    } catch (e) {
      setErr((e as Error).message);
    } finally { setBusy(false); }
  }
  return (
    <Dialog open={!!product} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{product?.name}</DialogTitle>
          <DialogDescription>{product && `${formatRub(product.priceKop)} за кг`}</DialogDescription>
        </DialogHeader>
        <Display label="Вес, граммы" value={grams ? `${grams.toLocaleString("ru-RU")} г` : "0 г"} hint={product && grams ? `К оплате ${formatRub(lineGross(product.priceKop, grams))}` : "Введите вес или возьмите с весов"} />
        <Button variant="outline" className="h-11 rounded-xl" onClick={read} disabled={busy}>
          {busy ? <Loader2 className="animate-spin" /> : <Scale />} С весов · {scale.title}
        </Button>
        {err && <p className="text-xs text-warning">{err}</p>}
        <Numpad value={v} onChange={setV} maxLength={6} />
        <DialogFooter>
          <BigButton className="w-full" disabled={!grams || grams > 100_000} onClick={() => onConfirm(grams)}>Добавить</BigButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Количество в строке чека. */
export function QtyDialog({ line, onClose, onSave, onRemove, onWeight, onMods }: { line: CartLine | null; onClose: () => void; onSave: (qtyMilli: number) => void; onRemove: () => void; onWeight: () => void; onMods?: () => void }) {
  const [v, setV] = useState("");
  if (!line) return null;
  const weighted = line.product.isWeighted;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{line.product.name}</DialogTitle>
          <DialogDescription>Сейчас: {qtyLabel(line.qtyMilli, weighted, line.product.unit)}</DialogDescription>
        </DialogHeader>
        {weighted ? (
          <BigButton variant="outline" onClick={onWeight}><Scale /> Изменить вес</BigButton>
        ) : (
          <>
            <Display label="Количество, шт" value={v || String(line.qtyMilli / 1000)} />
            <Numpad value={v} onChange={setV} maxLength={3} />
          </>
        )}
        {onMods && <BigButton variant="outline" onClick={onMods}><SlidersHorizontal /> Изменить модификаторы</BigButton>}
        <DialogFooter className="grid grid-cols-2 gap-2 sm:grid-cols-2">
          <BigButton variant="destructive" onClick={onRemove}><Trash2 /> Удалить</BigButton>
          {!weighted && <BigButton disabled={!Number(v)} onClick={() => onSave(Number(v) * 1000)}>Сохранить</BigButton>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Скидка на чек: процент или сумма. Больше лимита — понадобится PIN управляющего. */
export function DiscountDialog({ open, subtotalKop, maxPercent, onClose, onApply }: { open: boolean; subtotalKop: number; maxPercent: number; onClose: () => void; onApply: (d: { bp: number; kop: number }) => void }) {
  const [mode, setMode] = useState<"pct" | "rub">("pct");
  const [v, setV] = useState("");
  const bp = mode === "pct" ? Math.round(Number((v || "0").replace(",", ".")) * 100) : 0;
  const kop = mode === "rub" ? inputToKop(v) : 0;
  const pct = mode === "pct" ? bp / 100 : subtotalKop ? (kop / subtotalKop) * 100 : 0;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Скидка на чек</DialogTitle>
          <DialogDescription>Без подтверждения — до {maxPercent}%. Больше — нужен PIN управляющего.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-2">
          <Button variant={mode === "pct" ? "default" : "outline"} className="h-10 rounded-xl" onClick={() => { setMode("pct"); setV(""); }}>Процент</Button>
          <Button variant={mode === "rub" ? "default" : "outline"} className="h-10 rounded-xl" onClick={() => { setMode("rub"); setV(""); }}>Рубли</Button>
        </div>
        {mode === "pct" && (
          <div className="grid grid-cols-4 gap-2">
            {[5, 10, 15, 20].map((p) => <Button key={p} variant="outline" className="h-10 rounded-xl" onClick={() => setV(String(p))}>{p}%</Button>)}
          </div>
        )}
        <Display label={mode === "pct" ? "Скидка, %" : "Скидка, ₽"} value={mode === "pct" ? `${v || 0}%` : formatRub(kop)} hint={pct > maxPercent ? "Нужно подтверждение управляющего" : undefined} tone={pct > maxPercent ? "danger" : undefined} />
        <Numpad value={v} onChange={setV} decimals={mode === "rub" ? 2 : 0} maxLength={mode === "pct" ? 3 : 7} />
        <DialogFooter className="grid grid-cols-2 gap-2 sm:grid-cols-2">
          <BigButton variant="outline" onClick={() => onApply({ bp: 0, kop: 0 })}>Без скидки</BigButton>
          <BigButton disabled={(mode === "pct" && (bp <= 0 || bp > 10000)) || (mode === "rub" && (kop <= 0 || kop >= subtotalKop))} onClick={() => onApply({ bp, kop })}>Применить</BigButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Выбор сотрудника и ввод PIN — для входа кассира и подтверждения управляющим. */
function PinPicker({ people, onSubmit, busy, submitLabel }: { people: Cashier[]; onSubmit: (userId: string, pin: string) => void; busy: boolean; submitLabel: string }) {
  const [who, setWho] = useState<string | null>(people.length === 1 ? people[0].id : null);
  const [pin, setPin] = useState("");
  if (!people.length) return <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">Ни у кого из сотрудников с этим правом ещё нет PIN. Его задают в меню кассы → «PIN для кассы».</p>;
  return (
    <div className="grid gap-3">
      <div className="flex max-h-40 flex-wrap gap-2 overflow-y-auto">
        {people.map((p) => (
          <button key={p.id} type="button" onClick={() => { setWho(p.id); setPin(""); }} className={cn("flex items-center gap-2 rounded-xl border px-3 py-2 text-left text-sm transition-colors", who === p.id ? "border-olive bg-olive-soft text-foreground dark:bg-olive/20" : "bg-card hover:bg-muted")}>
            <UserRound className="size-4 text-muted-foreground" />{p.name}
          </button>
        ))}
      </div>
      {who && (
        <>
          <div className="flex justify-center gap-3 py-1" aria-label="Введено цифр PIN">
            {[0, 1, 2, 3, 4, 5].map((i) => <span key={i} className={cn("size-3.5 rounded-full border", i < pin.length ? "border-foreground bg-foreground" : "border-muted-foreground/40", i >= 4 && pin.length < 5 && i >= pin.length && "opacity-40")} />)}
          </div>
          <Numpad value={pin} onChange={setPin} maxLength={6} />
          <BigButton disabled={pin.length < 4 || busy} onClick={() => onSubmit(who, pin)}>{busy && <Loader2 className="animate-spin" />}{submitLabel}</BigButton>
        </>
      )}
    </div>
  );
}

export function ApprovalDialog({ open, reason, approvers, onClose, onApprove }: { open: boolean; reason: string; approvers: Cashier[]; onClose: () => void; onApprove: (a: { userId: string; pin: string }) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Lock className="size-4" /> Подтверждение управляющего</DialogTitle>
          <DialogDescription>{reason}</DialogDescription>
        </DialogHeader>
        <PinPicker people={approvers} busy={busy} submitLabel="Подтвердить" onSubmit={async (userId, pin) => { setBusy(true); try { await onApprove({ userId, pin }); } finally { setBusy(false); } }} />
      </DialogContent>
    </Dialog>
  );
}

/**
 * Экран блокировки: кассир выбирает себя и вводит PIN.
 * Что показать, решает gate из GET /pos/bootstrap (QA11-BUG-2): нет ни одного PIN — руководитель с users.manage
 * назначает PIN, сотрудник, который сам может стоять за кассой, задаёт свой (POST /pos/pin) и входит (POST /pos/cashier),
 * остальным — просьба к руководителю. Без gate (старый кэш) — как раньше: по списку кассиров и canManagePin.
 */
export function LockScreen({ cashiers, outlet, onLogin, onCancel, canManagePin, onSetPin, gate }: {
  cashiers: Cashier[];
  outlet: string;
  onLogin: (userId: string, pin: string) => Promise<void>;
  onCancel?: () => void;
  canManagePin?: boolean;
  onSetPin?: () => void;
  gate?: PosGate | null;
}) {
  const [busy, setBusy] = useState(false);
  const noPins = gate ? gate.code === "no_cashiers_with_pin" : cashiers.length === 0;
  const canSetOwn = !!gate && gate.canSetOwnPin && gate.selfCanCashier && !gate.selfHasPin;
  const canAssign = gate ? gate.canAssignPins : !!canManagePin;
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-background/95 p-4 backdrop-blur-sm">
      <div className="w-full max-w-sm rounded-2xl border bg-card p-5 shadow-lg">
        <div className="mb-1 text-xs font-medium text-muted-foreground">ХЛЕБНО · Касса · {outlet}</div>
        <h2 className="mb-4 text-lg font-semibold">Кто за кассой?</h2>
        {noPins ? (
          <div className="grid gap-3">
            {(canAssign || canSetOwn) && onSetPin ? (
              <>
                <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
                  {canAssign
                    ? "Ни у кого из сотрудников с правом кассы ещё нет PIN. Меню кассы закрыто этим окном — задайте PIN здесь. Свой PIN сохраняется сразу, PIN коллегам назначает руководитель с правом управления пользователями."
                    : "Ни у кого из сотрудников с правом кассы ещё нет PIN. Задайте свой PIN — после этого выберите себя и войдите на кассу. PIN коллегам назначает руководитель."}
                </p>
                <BigButton type="button" onClick={onSetPin}><KeyRound /> Задать PIN</BigButton>
              </>
            ) : (
              <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">Ни у кого из сотрудников с правом кассы ещё нет PIN. Попросите руководителя задать его: в меню кассы → «PIN для кассы».</p>
            )}
            <Button variant="ghost" className="w-full" asChild><Link href="/">Вернуться в ХЛЕБНО OS</Link></Button>
          </div>
        ) : (
          <>
            <PinPicker people={cashiers} busy={busy} submitLabel="Войти" onSubmit={async (userId, pin) => { setBusy(true); try { await onLogin(userId, pin); } finally { setBusy(false); } }} />
            {canSetOwn && onSetPin && <Button variant="ghost" className="mt-3 w-full" onClick={onSetPin}><KeyRound className="size-4" /> Задать свой PIN</Button>}
          </>
        )}
        {onCancel && <Button variant="ghost" className="mt-3 w-full" onClick={onCancel}>Отмена</Button>}
      </div>
    </div>
  );
}

export function SetPinDialog({ open, candidates, onClose, onSave }: { open: boolean; candidates: { id: string; name: string; hasPin: boolean }[] | null; onClose: () => void; onSave: (pin: string, userId: string | null) => Promise<void> }) {
  const [pin, setPin] = useState("");
  const [who, setWho] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) { setPin(""); onClose(); } }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>PIN для кассы</DialogTitle>
          <DialogDescription>4–6 цифр. По PIN кассир быстро входит на кассу, а управляющий подтверждает возвраты и большие скидки. Не используйте 1111 или 1234.</DialogDescription>
        </DialogHeader>
        {candidates && (
          <select className="h-10 rounded-xl border bg-background px-3 text-sm" value={who ?? ""} onChange={(e) => setWho(e.target.value || null)} aria-label="Сотрудник">
            <option value="">Мой PIN</option>
            {candidates.map((c) => <option key={c.id} value={c.id}>{c.name}{c.hasPin ? " · PIN задан" : ""}</option>)}
          </select>
        )}
        <Display label="Новый PIN" value={pin ? "•".repeat(pin.length) : "—"} />
        <Numpad value={pin} onChange={setPin} maxLength={6} />
        <BigButton disabled={pin.length < 4 || busy} onClick={async () => { setBusy(true); try { await onSave(pin, who); setPin(""); } finally { setBusy(false); } }}>Сохранить PIN</BigButton>
      </DialogContent>
    </Dialog>
  );
}

export function MoneyDialog({ open, title, description, submitLabel, withReason, onClose, onSubmit, quick, allowZero }: { allowZero?: boolean; open: boolean; title: string; description?: string; submitLabel: string; withReason?: boolean; quick?: number[]; onClose: () => void; onSubmit: (kop: number, reason: string) => Promise<void> }) {
  const [v, setV] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) { setV(""); setReason(""); onClose(); } }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <Display label="Сумма" value={formatRub(inputToKop(v))} />
        {quick && <div className="grid grid-cols-4 gap-2">{quick.map((q) => <Button key={q} variant="outline" className="h-10 rounded-xl" onClick={() => setV(kopToStr(q))}>{formatRub(q, { noSymbol: true })}</Button>)}</div>}
        <Numpad value={v} onChange={setV} decimals={2} />
        {withReason && <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Причина: размен, инкассация…" maxLength={200} className="h-10 rounded-xl" />}
        <BigButton disabled={busy || (!allowZero && inputToKop(v) <= 0)} onClick={async () => { setBusy(true); try { await onSubmit(inputToKop(v), reason.trim()); setV(""); setReason(""); } finally { setBusy(false); } }}>
          {busy && <Loader2 className="animate-spin" />}{submitLabel}
        </BigButton>
      </DialogContent>
    </Dialog>
  );
}

export function TotalsTable({ t, opening }: { t: ShiftTotals; opening: number }) {
  const rows: [string, number, string?][] = [
    ["Продажи", t.salesKop, `${t.salesCount} чек.`], ["  наличными", t.salesCashKop], ["  картой", t.salesCardKop - (t.salesSbpKop ?? 0)], ["  по СБП", t.salesSbpKop ?? 0], ["Скидки", t.discountKop],
    ["Возвраты", t.refundsKop, `${t.refundsCount} чек.`],
    ...(t.refundsCardKop || t.refundsCashKop ? ([["  на карту", t.refundsCardKop - (t.refundsSbpKop ?? 0)], ["  по СБП", t.refundsSbpKop ?? 0], ["  наличными", t.refundsCashKop]] as [string, number][]) : []),
    ["Выручка", t.netKop], ["В кассе на начало", opening], ["Внесения", t.cashInKop], ["Изъятия", t.cashOutKop],
  ];
  // Предоплаты по заказам — отдельно от выручки (в старых Z-отчётах полей нет).
  if (t.prepaymentsKop || t.prepayRefundsKop || t.prepaidOffsetKop) {
    rows.push(
      ["Предоплаты (аванс, не выручка)", t.prepaymentsKop ?? 0, `${t.prepaymentsCount ?? 0} чек.`], ["  наличными", t.prepaymentsCashKop ?? 0], ["  картой", (t.prepaymentsCardKop ?? 0) - (t.prepaymentsSbpKop ?? 0)], ["  по СБП", t.prepaymentsSbpKop ?? 0],
      ["Возвраты предоплат", t.prepayRefundsKop ?? 0, `${t.prepayRefundsCount ?? 0} чек.`], ["Зачтено предоплат при выдаче", t.prepaidOffsetKop ?? 0, `${t.settlementsCount ?? 0} зак.`],
    );
  }
  return (
    <div className="rounded-xl border">
      {rows.map(([l, v, h], i) => (
        <div key={`${i}-${l}`} className={cn("flex items-center justify-between gap-3 border-b px-3 py-1.5 text-sm last:border-b-0", l === "Выручка" && "font-semibold")}>
          <span className={cn(l.startsWith("  ") && "pl-3 text-muted-foreground")}>{l.trim()}{h && <span className="ml-1.5 text-xs text-muted-foreground">{h}</span>}</span>
          <span className="num">{formatRub(v)}</span>
        </div>
      ))}
      <div className="flex items-center justify-between gap-3 bg-muted/50 px-3 py-2 text-sm font-semibold">
        <span>Наличных должно быть</span><span className="num">{formatRub(t.expectedCashKop)}</span>
      </div>
    </div>
  );
}

/** Расход сырья за смену: кофе и напитки, проданные «по техкарте». Нет продаж по техкарте — блок не показывается. */
export function ConsumptionList({ rows }: { rows?: ConsumptionRow[] }) {
  if (!rows?.length) return null;
  return (
    <div className="rounded-xl border">
      <div className="border-b px-3 py-1.5 text-sm font-semibold">Расход сырья за смену</div>
      {rows.map((c) => (
        <div key={c.itemId} className="flex items-center justify-between gap-3 border-b px-3 py-1 text-sm last:border-b-0">
          <span className="min-w-0 truncate">{c.name}</span><span className="num shrink-0">{formatQtyHuman(c.qtyMilli, c.unit)}</span>
        </div>
      ))}
    </div>
  );
}

export function XReportDialog({ shift, onClose, onPrint, printing }: { shift: Shift | null; onClose: () => void; onPrint: () => void; printing: boolean }) {
  return (
    <Dialog open={!!shift} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>X-отчёт · смена №{shift?.number}</DialogTitle>
          <DialogDescription>Промежуточные итоги без закрытия смены. Средний чек {shift && formatRub(shift.totals.averageKop)}.</DialogDescription>
        </DialogHeader>
        {shift && <TotalsTable t={shift.totals} opening={shift.openingCashKop} />}
        {shift && <ConsumptionList rows={shift.consumption} />}
        <BigButton variant="outline" onClick={onPrint} disabled={printing}>{printing && <Loader2 className="animate-spin" />}Напечатать X-отчёт на кассе</BigButton>
      </DialogContent>
    </Dialog>
  );
}

export function CloseShiftDialog({ shift, onClose, onConfirm }: { shift: Shift | null; onClose: () => void; onConfirm: (countedKop: number | null) => Promise<void> }) {
  const [v, setV] = useState("");
  const [busy, setBusy] = useState(false);
  if (!shift) return null;
  const counted = v ? inputToKop(v) : null;
  const diff = counted === null ? null : counted - shift.totals.expectedCashKop;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Закрыть смену №{shift.number} (Z-отчёт)</DialogTitle>
          <DialogDescription>Пересчитайте наличные в ящике и введите сумму. Касса напечатает Z-отчёт, итоги сохранятся в системе.</DialogDescription>
        </DialogHeader>
        <TotalsTable t={shift.totals} opening={shift.openingCashKop} />
        <ConsumptionList rows={shift.consumption} />
        <Display label="Пересчитано наличных" value={counted === null ? "Не пересчитано" : formatRub(counted)} hint={diff === null ? undefined : diff === 0 ? "Сходится" : diff > 0 ? `Излишек ${formatRub(diff)}` : `Недостача ${formatRub(-diff)}`} tone={diff === null || diff === 0 ? "olive" : "danger"} />
        <Numpad value={v} onChange={setV} decimals={2} />
        <BigButton disabled={busy} onClick={async () => { setBusy(true); try { await onConfirm(counted); setV(""); } finally { setBusy(false); } }}>{busy && <Loader2 className="animate-spin" />}Закрыть смену</BigButton>
      </DialogContent>
    </Dialog>
  );
}
