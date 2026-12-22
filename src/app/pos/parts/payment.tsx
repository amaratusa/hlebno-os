"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { AlertTriangle, Banknote, CheckCircle2, CreditCard, Loader2, Mail, QrCode, Split, WifiOff, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ApiError } from "@/lib/api-client";
import { formatRub } from "@/lib/money";
import { normalizeContact } from "@/lib/pos/calc";
import { CHANNEL_LABELS, POLL_MS, fmtCountdown, isFinal, secondsLeft, type PaymentChannel, type PaymentView } from "@/lib/pos/payments";
import { cn } from "@/lib/utils";
import { displayPayOf, type PayApi } from "../pay-api";
import { Numpad, inputToKop, kopToStr } from "./numpad";
import { BigButton } from "./dialogs";

export interface PayInput {
  /** Все безналичные (карта и СБП вместе). Из них СБП — sbpKop. */
  cardKop: number; sbpKop: number; tenderedKop: number; cardRrn: string | null; cardAuthCode: string | null;
  /** Одобренные платежи терминала и СБП, которыми оплачен чек. */
  paymentIds: string[];
  /** Карта подтверждена кассиром без связи с сервером: чек уходит как офлайн-продажа. */
  offlineCard: boolean;
  customerContact: string | null; electronicOnly: boolean;
}

type Method = "cash" | "card" | "sbp" | "mixed";
type Legs = Partial<Record<PaymentChannel, PaymentView>>;
interface Attempt { channel: PaymentChannel; amountKop: number; view: PaymentView | null; starting: boolean; error: string | null; netError: boolean }

function quickCash(total: number): number[] {
  const out = new Set<number>([total]);
  for (const step of [10000, 50000, 100000, 200000, 500000]) {
    const v = Math.ceil(total / step) * step;
    if (v > total) out.add(v);
  }
  return [...out].sort((a, b) => a - b).slice(0, 5);
}

export function PaymentDialog({ open, totalKop, pay, onClose, onPay, title = "Оплата", dueLabel = "К оплате", submitLabel = "Пробить чек" }: { open: boolean; totalKop: number; pay: PayApi; onClose: () => void; onPay: (p: PayInput) => Promise<void>; title?: string; dueLabel?: string; submitLabel?: string }) {
  const [method, setMethod] = useState<Method>("cash");
  const [cash, setCash] = useState("");
  const [cardPart, setCardPart] = useState("");
  const [sbpPart, setSbpPart] = useState("");
  const [field, setField] = useState<"cash" | "card" | "sbp">("cash");
  const [contact, setContact] = useState("");
  const [dataMatrix, setDataMatrix] = useState("");
  const [electronicOnly, setElectronicOnly] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [manualRrn, setManualRrn] = useState("");
  const [legs, setLegs] = useState<Legs>({});
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [busy, setBusy] = useState(false);
  const [failedSubmit, setFailedSubmit] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const submitting = useRef(false);

  const cardCfg = pay.payments?.card ?? null;
  const sbpCfg = pay.payments?.sbp ?? null;
  const cardProvider = cardCfg?.mode === "provider";
  /** Терминал подключён, но связи нет: карту подтверждает кассир (чек уйдёт в очередь). */
  const cardOffline = cardProvider && !pay.online && pay.allowOfflineSale;
  const cardViaProvider = cardProvider && pay.online;
  const cardNoLink = cardProvider && !pay.online && !pay.allowOfflineSale;
  const sbpOn = sbpCfg?.mode === "provider" && pay.online;
  const sbpReason = sbpCfg?.mode !== "provider" ? (sbpCfg?.reason ?? "СБП не подключён к этой точке") : "Нет связи с сервером — СБП недоступен";

  const cardAmt = method === "card" ? totalKop : method === "mixed" ? Math.min(inputToKop(cardPart), totalKop) : 0;
  const sbpAmt = method === "sbp" ? totalKop : method === "mixed" ? Math.min(inputToKop(sbpPart), totalKop - cardAmt) : 0;
  const cashDue = totalKop - cardAmt - sbpAmt;
  const tendered = cashDue > 0 ? (cash ? inputToKop(cash) : 0) : 0;
  const change = Math.max(0, tendered - cashDue);
  const cashOk = cashDue === 0 || tendered >= cashDue;
  const contactOk = !contact.trim() || !!normalizeContact(contact);
  const mixedOk = method !== "mixed" || (cardAmt + sbpAmt > 0 && cashDue >= 0 && (cardAmt + sbpAmt < totalKop || (cardAmt > 0 && sbpAmt > 0)));
  const sbpBlocked = sbpAmt > 0 && !sbpOn;
  const locked = Object.values(legs).some((l) => l?.status === "APPROVED");

  const legOf = (ch: PaymentChannel, amount: number) => (legs[ch]?.status === "APPROVED" && legs[ch]!.amountKop === amount ? legs[ch]! : null);
  const cardLeg = cardAmt > 0 ? legOf("CARD", cardAmt) : null;
  const sbpLeg = sbpAmt > 0 ? legOf("SBP", sbpAmt) : null;
  const cardDone = cardAmt === 0 || !!cardLeg || (!cardViaProvider && confirmed);
  const sbpDone = sbpAmt === 0 || !!sbpLeg;
  const allDone = cardDone && sbpDone;
  const baseOk = cashOk && contactOk && mixedOk && !sbpBlocked && !busy && !cardNoLink;
  const nextLeg: PaymentChannel | null = baseOk && !attempt ? (cardAmt > 0 && cardViaProvider && !cardDone ? "CARD" : sbpAmt > 0 && !sbpDone ? "SBP" : null) : null;
  const canSubmit = baseOk && allDone && !attempt;

  const reset = useCallback(() => {
    setMethod("cash"); setCash(""); setCardPart(""); setSbpPart(""); setField("cash"); setContact(""); setElectronicOnly(false); setConfirmed(false); setManualRrn("");
    setLegs({}); setAttempt(null); setFailedSubmit(false); setManualOpen(false); submitting.current = false;
  }, []);

  // Экран покупателя: ожидание, успех или отказ электронной оплаты.
  const { onDisplay } = pay;
  useEffect(() => {
    if (!onDisplay) return;
    onDisplay(open && attempt ? displayPayOf(attempt.view, attempt.channel, attempt.amountKop, false) : null);
  }, [open, attempt, onDisplay]);
  useEffect(() => () => onDisplay?.(null), [onDisplay]);

  // Опрос состояния платежа.
  const attemptId = attempt?.view?.id ?? null;
  const attemptPending = !!attempt && !!attempt.view && !isFinal(attempt.view.status);
  useEffect(() => {
    if (!open || !attemptId || !attemptPending) return;
    let stop = false;
    const tick = async () => {
      try {
        const v = await pay.get(attemptId);
        if (stop) return;
        setAttempt((a) => (a && a.view?.id === v.id ? { ...a, view: v, netError: false, error: null } : a));
        if (v.status === "APPROVED") setLegs((l) => ({ ...l, [v.channel]: v }));
      } catch (e) {
        if (!stop) setAttempt((a) => (a ? { ...a, netError: !(e instanceof ApiError), error: e instanceof ApiError ? e.message : null } : a));
      }
    };
    const t = window.setInterval(() => void tick(), POLL_MS);
    return () => { stop = true; window.clearInterval(t); };
    // pay меняется на каждый рендер родителя, а опросу нужны только id и состояние.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, attemptId, attemptPending]);

  // Оплачено: коротко показываем результат и возвращаемся к чеку (он пробьётся сам).
  const approvedNow = attempt?.view?.status === "APPROVED";
  useEffect(() => {
    if (!approvedNow) return;
    const t = window.setTimeout(() => setAttempt(null), 1200);
    return () => window.clearTimeout(t);
  }, [approvedNow]);

  async function startLeg(channel: PaymentChannel) {
    const amount = channel === "CARD" ? cardAmt : sbpAmt;
    setManualOpen(false);
    setAttempt({ channel, amountKop: amount, view: null, starting: true, error: null, netError: false });
    try {
      const v = await pay.start(channel, amount);
      setAttempt({ channel, amountKop: amount, view: v, starting: false, error: v.status === "ERROR" ? v.message : null, netError: false });
      if (v.status === "APPROVED") setLegs((l) => ({ ...l, [channel]: v }));
    } catch (e) {
      setAttempt({ channel, amountKop: amount, view: null, starting: false, error: e instanceof ApiError ? e.message : "Нет связи с сервером. Платёж не начат", netError: !(e instanceof ApiError) });
    }
  }
  async function cancelAttempt() {
    const a = attempt;
    if (!a) return;
    if (a.view && !isFinal(a.view.status)) {
      try {
        const v = await pay.cancel(a.view.id);
        if (v.status === "APPROVED") { setLegs((l) => ({ ...l, [v.channel]: v })); setAttempt({ ...a, view: v }); toast.info("Платёж уже прошёл"); return; }
      } catch (e) {
        toast.error(e instanceof ApiError ? e.message : "Не удалось отменить: нет связи. Проверьте платёж позже");
        return;
      }
    }
    setAttempt(null);
  }
  async function emulate(decision: "paid" | "declined") {
    if (!attempt?.view) return;
    try {
      const v = await pay.emulate(attempt.view.id, decision);
      setAttempt((a) => (a ? { ...a, view: v } : a));
      if (v.status === "APPROVED") setLegs((l) => ({ ...l, [v.channel]: v }));
    } catch (e) { toast.error(e instanceof ApiError ? e.message : "Нет связи с сервером"); }
  }
  /** Терминал не отвечает: отменяем ожидание и записываем карту как подтверждённую руководителем. */
  async function manualConfirm() {
    const amount = attempt?.amountKop ?? cardAmt;
    try {
      if (attempt?.view && !isFinal(attempt.view.status)) {
        const c = await pay.cancel(attempt.view.id).catch(() => null);
        if (c?.status === "APPROVED") { setLegs((l) => ({ ...l, CARD: c })); setAttempt(null); toast.info("Терминал успел одобрить оплату"); return; }
      }
      const v = await pay.manual(amount, manualRrn.trim() || null);
      if (!v) return;
      setLegs((l) => ({ ...l, CARD: v }));
      setAttempt(null); setManualOpen(false);
    } catch (e) { toast.error(e instanceof ApiError ? e.message : "Нет связи с сервером"); }
  }
  async function reverseLegs() {
    const list = Object.values(legs).filter((l): l is PaymentView => !!l && l.status === "APPROVED");
    for (const l of list) {
      try {
        const v = await pay.reverse(l.id, "Покупатель отказался от покупки");
        if (!v) return;
        setLegs((x) => { const n = { ...x }; delete n[l.channel]; return n; });
        toast.success(`Возврат ${formatRub(l.amountKop)}: ${v.status === "APPROVED" ? "выполнен" : v.message ?? v.status}`);
      } catch (e) { toast.error(e instanceof ApiError ? e.message : "Не удалось вернуть оплату"); return; }
    }
  }

  async function submit() {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setFailedSubmit(false);
    try {
      const ids = [cardLeg, sbpLeg].filter((l): l is PaymentView => !!l).map((l) => l.id);
      const cardManual = cardAmt > 0 && !cardLeg;
      await onPay({
        cardKop: cardAmt + sbpAmt, sbpKop: sbpAmt, tenderedKop: cashDue > 0 ? (tendered || cashDue) : 0,
        cardRrn: cardManual ? manualRrn.trim() || null : cardLeg?.rrn ?? null, cardAuthCode: cardLeg?.authCode ?? null, paymentIds: ids, offlineCard: cardManual && cardOffline,
        customerContact: contact.trim() || null, electronicOnly: electronicOnly && !!contact.trim(),
      });
      if (dataMatrix.trim()) {
        void fetch("/api/ops/compliance/znak", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "retire", rawCode: dataMatrix.trim(), reasonText: "Выбытие на кассе (POS)" }),
        }).catch(() => undefined);
        setDataMatrix("");
      }
      reset();
    } catch {
      setFailedSubmit(true);
      submitting.current = false;
    } finally { setBusy(false); }
  }
  // Деньги списаны — чек пробиваем сам, не заставляя кассира искать кнопку.
  useEffect(() => {
    if (open && locked && canSubmit && !failedSubmit && !busy && !submitting.current) void submit();
    // submit берёт актуальные значения из замыкания рендера.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, locked, canSubmit, failedSubmit, busy]);

  const tabs = [
    { k: "cash" as const, label: "Наличные", icon: Banknote, off: false },
    { k: "card" as const, label: "Карта", icon: CreditCard, off: cardNoLink },
    { k: "sbp" as const, label: "СБП", icon: QrCode, off: !sbpOn },
    { k: "mixed" as const, label: "Смешанная", icon: Split, off: false },
  ];

  const primary = nextLeg === "CARD" ? `Оплатить картой на терминале · ${formatRub(cardAmt)}` : nextLeg === "SBP" ? `Показать QR СБП · ${formatRub(sbpAmt)}` : `${submitLabel} · ${formatRub(totalKop)}`;

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !busy && !attempt && !locked) { reset(); onClose(); } }}>
      <DialogContent className="max-h-[94dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{dueLabel} <span className="num font-semibold text-foreground">{formatRub(totalKop)}</span></DialogDescription>
        </DialogHeader>

        {attempt ? (
          <WaitPanel
            attempt={attempt} canManual={cardCfg?.allowManual ?? false} manualOpen={manualOpen} setManualOpen={setManualOpen} manualRrn={manualRrn} setManualRrn={setManualRrn}
            onCancel={cancelAttempt} onRetry={() => void startLeg(attempt.channel)} onBack={() => setAttempt(null)} onEmulate={emulate} onManual={manualConfirm}
          />
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {tabs.map((t) => (
                <Button
                  key={t.k} variant={method === t.k ? "default" : "outline"} className="h-12 rounded-xl text-base" disabled={t.off || locked}
                  onClick={() => { setMethod(t.k); setConfirmed(false); setField(t.k === "mixed" ? "card" : "cash"); }}
                >
                  <t.icon /> {t.label}
                </Button>
              ))}
            </div>
            {!pay.online && (
              <p className="flex items-start gap-2 rounded-xl bg-warning-soft px-3 py-2 text-sm"><WifiOff className="mt-0.5 size-4 shrink-0" />
                <span>Нет связи с сервером: платежи по СБП и через терминал недоступны. Наличные работают{pay.allowOfflineSale ? "; карту подтвердите по слипу терминала, чек уйдёт в очередь" : ""}.</span>
              </p>
            )}
            {pay.online && sbpCfg?.mode !== "provider" && (method === "sbp" || method === "mixed") && (
              <p className="rounded-xl bg-muted px-3 py-2 text-sm text-muted-foreground">{sbpReason}. Подключить: Настройки → Платежи.</p>
            )}
            {locked && (
              <div className="grid gap-2 rounded-xl border border-olive/40 bg-olive-soft px-3 py-2 text-sm dark:bg-olive/15">
                <div className="flex items-center gap-2 font-medium text-olive"><CheckCircle2 className="size-4" /> Оплачено: {Object.values(legs).filter((l) => l?.status === "APPROVED").map((l) => `${CHANNEL_LABELS[l!.channel]} ${formatRub(l!.amountKop)}${l!.manual ? " (вручную)" : ""}`).join(" + ")}</div>
                {failedSubmit && <p className="text-destructive">Деньги списаны, но чек не пробит. Нажмите «{submitLabel}» ещё раз или верните оплату.</p>}
                <div><Button variant="outline" size="sm" className="rounded-lg" disabled={busy} onClick={() => void reverseLegs()}>Вернуть оплату клиенту</Button></div>
              </div>
            )}
            <div className="grid gap-4 md:grid-cols-2">
              <div className="grid content-start gap-3">
                {method === "mixed" && (
                  <>
                    <Tile active={field === "card"} disabled={locked} onClick={() => setField("card")} label="Картой" value={formatRub(cardAmt)} />
                    {sbpOn && <Tile active={field === "sbp"} disabled={locked} onClick={() => setField("sbp")} label="По СБП" value={formatRub(sbpAmt)} />}
                  </>
                )}
                {cashDue > 0 && (
                  <button type="button" disabled={locked} onClick={() => setField("cash")} className={cn("rounded-xl border px-4 py-3 text-left", field === "cash" ? "border-olive ring-2 ring-olive/30" : "bg-muted/40")}>
                    <div className="text-xs text-muted-foreground">Наличными {formatRub(cashDue)} · получено</div>
                    <div className="num text-2xl font-semibold">{cash ? formatRub(tendered) : "без сдачи"}</div>
                  </button>
                )}
                {cashDue > 0 && (
                  <div className={cn("rounded-xl px-4 py-3", cashOk ? "bg-olive-soft dark:bg-olive/15" : "bg-danger-soft dark:bg-destructive/15")}>
                    <div className="text-xs text-muted-foreground">{cashOk ? "Сдача" : "Не хватает"}</div>
                    <div className={cn("num text-3xl font-semibold", cashOk ? "text-olive" : "text-destructive")}>{formatRub(cashOk ? change : cashDue - tendered)}</div>
                  </div>
                )}
                {cardAmt > 0 && (
                  <div className="rounded-xl border p-3 text-sm">
                    <div className="font-medium">Карта: {formatRub(cardAmt)}</div>
                    {cardViaProvider ? (
                      cardLeg ? (
                        <p className="mt-1 text-olive">Одобрено · RRN {cardLeg.rrn ?? "—"}{cardLeg.manual ? " · вручную" : ""}{cardLeg.emulated ? " · эмулятор" : ""}</p>
                      ) : (
                        <p className="mt-1 text-muted-foreground">Сумма уйдёт на терминал «{cardCfg?.title}»{cardCfg?.emulated ? " (эмулятор)" : ""}. Чек пробьётся после одобрения банка.</p>
                      )
                    ) : cardNoLink ? (
                      <p className="mt-1 text-destructive">Терминал недоступен без связи.</p>
                    ) : (
                      <div className="mt-2 grid gap-2">
                        {cardCfg?.reason && <p className="text-xs text-muted-foreground">{cardCfg.reason}</p>}
                        <label className="flex items-start gap-2">
                          <Checkbox checked={confirmed} onCheckedChange={(v) => setConfirmed(v === true)} className="mt-0.5" />
                          <span>Наберите сумму на терминале банка. Когда терминал напечатает «Одобрено», отметьте здесь.</span>
                        </label>
                        <Input value={manualRrn} onChange={(e) => setManualRrn(e.target.value.replace(/\D/g, "").slice(0, 20))} placeholder="RRN со слипа (по желанию)" className="h-9 rounded-lg" inputMode="numeric" />
                      </div>
                    )}
                  </div>
                )}
                {sbpAmt > 0 && (
                  <div className="rounded-xl border p-3 text-sm">
                    <div className="font-medium">СБП: {formatRub(sbpAmt)}</div>
                    {sbpLeg ? <p className="mt-1 text-olive">Оплачено по СБП{sbpLeg.emulated ? " · эмулятор" : ""}</p> : <p className="mt-1 text-muted-foreground">Покажем QR на экране и на экране покупателя. Чек пробьётся после оплаты.</p>}
                  </div>
                )}
                <div className="grid gap-2 rounded-xl border p-3">
                  <label className="flex items-center gap-2 text-sm font-medium"><Mail className="size-4 text-muted-foreground" /> Электронный чек</label>
                  <Input value={contact} onChange={(e) => setContact(e.target.value)} placeholder="Телефон или e-mail покупателя" className="h-10 rounded-xl" inputMode="email" aria-invalid={!contactOk} />
                  {!contactOk && <p className="text-xs text-destructive">Телефон в формате +7… или e-mail</p>}
                  {contact.trim() && contactOk && (
                    <label className="flex items-center gap-2 text-sm"><Checkbox checked={electronicOnly} onCheckedChange={(v) => setElectronicOnly(v === true)} /> Без бумажного чека</label>
                  )}
                </div>
                <div className="grid gap-1.5 rounded-xl border p-3">
                  <label className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                    <span className="flex items-center gap-1.5"><QrCode className="size-3.5" /> Честный ЗНАК (DataMatrix, опционально)</span>
                    <span className="rounded bg-warning-soft px-1.5 py-0.5 text-[10px] text-[color:var(--warning)]">Мок</span>
                  </label>
                  <Input value={dataMatrix} onChange={(e) => setDataMatrix(e.target.value)} placeholder="Скан DataMatrix для молочки / воды" className="h-9 rounded-xl font-mono text-xs" />
                </div>
              </div>
              <div className="grid content-start gap-3">
                {(cashDue > 0 && field === "cash") || method === "cash" ? (
                  <>
                    <div className="grid grid-cols-3 gap-2">
                      {quickCash(cashDue).map((q, i) => (
                        <Button key={q} variant="outline" className="h-11 rounded-xl" onClick={() => setCash(kopToStr(q))}>{i === 0 ? "Без сдачи" : formatRub(q)}</Button>
                      ))}
                    </div>
                    <Numpad value={cash} onChange={setCash} decimals={2} maxLength={8} />
                  </>
                ) : method === "mixed" && field === "sbp" ? (
                  <Numpad value={sbpPart} onChange={setSbpPart} decimals={2} maxLength={8} />
                ) : method === "mixed" ? (
                  <Numpad value={cardPart} onChange={setCardPart} decimals={2} maxLength={8} />
                ) : (
                  <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">{method === "sbp" ? "Оплата по СБП на всю сумму: покупатель сканирует QR в приложении банка. Сдачи нет." : "Оплата картой на всю сумму. Сдачи нет."}</p>
                )}
              </div>
            </div>
            <BigButton className="h-14 text-lg" disabled={nextLeg ? !baseOk : !canSubmit} onClick={() => (nextLeg ? void startLeg(nextLeg) : void submit())}>
              {busy && <Loader2 className="animate-spin" />} {primary}
            </BigButton>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Tile({ active, disabled, onClick, label, value }: { active: boolean; disabled?: boolean; onClick: () => void; label: string; value: string }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} className={cn("rounded-xl border px-4 py-3 text-left", active ? "border-olive ring-2 ring-olive/30" : "bg-muted/40")}>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="num text-2xl font-semibold">{value}</div>
    </button>
  );
}

/** Ожидание оплаты: СБП — QR на всю ширину с таймером, карта — «сумма на терминале». Результат и действия при сбое. */
function WaitPanel({ attempt, canManual, manualOpen, setManualOpen, manualRrn, setManualRrn, onCancel, onRetry, onBack, onEmulate, onManual }: {
  attempt: Attempt; canManual: boolean; manualOpen: boolean; setManualOpen: (v: boolean) => void; manualRrn: string; setManualRrn: (v: string) => void;
  onCancel: () => void; onRetry: () => void; onBack: () => void; onEmulate: (d: "paid" | "declined") => void; onManual: () => void;
}) {
  const v = attempt.view;
  const [now, setNow] = useState(() => Date.now());
  const [qr, setQr] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const pending = attempt.starting || (!!v && !isFinal(v.status));
  useEffect(() => {
    if (!pending) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [pending]);
  const code = v?.qrPayload ?? null;
  useEffect(() => {
    if (!code) return;
    let alive = true;
    void QRCode.toDataURL(code, { margin: 1, width: 560 }).then((u) => { if (alive) setQr(u); });
    return () => { alive = false; setQr(null); };
  }, [code]);
  const sbp = attempt.channel === "SBP";
  const left = pending && v ? secondsLeft(v.expiresAt, now) : null;
  const emulated = v?.emulated ?? false;
  const label = sbp ? "СБП" : "Карта";

  if (v?.status === "APPROVED") {
    return (
      <div className="grid justify-items-center gap-3 py-8 text-center">
        <CheckCircle2 className="size-16 text-olive" />
        <div className="text-2xl font-semibold">Оплачено · {label} {formatRub(attempt.amountKop)}</div>
        <div className="text-sm text-muted-foreground">{v.message}{v.rrn ? ` · RRN ${v.rrn}` : ""}</div>
        <Loader2 className="animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (!pending) {
    const text = !v ? attempt.error ?? "Платёж не начат"
      : v.status === "EXPIRED" ? v.message ?? (sbp ? "QR истёк: покупатель не оплатил" : "Терминал не ответил вовремя")
        : v.status === "CANCELLED" ? "Оплата отменена" : v.message ?? (v.status === "DECLINED" ? "Банк отклонил оплату" : "Ошибка оплаты");
    return (
      <div className="grid gap-4 py-2">
        <div className="grid justify-items-center gap-2 text-center">
          <XCircle className="size-14 text-destructive" />
          <div className="text-xl font-semibold">{label}: {v?.status === "EXPIRED" ? "время вышло" : v?.status === "CANCELLED" ? "отменено" : "не прошла"}</div>
          <p className="max-w-md text-sm text-muted-foreground">{text}</p>
          {emulated && <span className="rounded-full bg-warning-soft px-3 py-0.5 text-xs font-medium">эмулятор</span>}
        </div>
        {v?.slipText && <pre className="max-h-40 overflow-auto rounded-xl bg-muted p-3 font-mono text-xs whitespace-pre-wrap">{v.slipText}</pre>}
        <div className="grid gap-2 sm:grid-cols-2">
          <BigButton className="h-12" onClick={onRetry}>Повторить</BigButton>
          <Button variant="outline" className="h-12 rounded-xl" onClick={onBack}>Другой способ оплаты</Button>
        </div>
        {!sbp && canManual && v && <ManualBlock open={manualOpen} setOpen={setManualOpen} rrn={manualRrn} setRrn={setManualRrn} onConfirm={onManual} />}
      </div>
    );
  }
  return (
    <div className="grid gap-4 py-2">
      <div className="grid justify-items-center gap-1 text-center">
        <div className="text-sm text-muted-foreground">{sbp ? "Оплата по СБП" : "Оплата картой на терминале"}{emulated ? " · эмулятор" : ""}</div>
        <div className="num text-4xl font-semibold">{formatRub(attempt.amountKop)}</div>
      </div>
      {sbp ? (
        <div className="grid justify-items-center gap-2">
          {qr ? (
            // eslint-disable-next-line @next/next/no-img-element -- QR-код из data URL
            <img src={qr} alt="QR-код для оплаты по СБП" className="size-[min(70vw,22rem)] rounded-2xl border bg-white p-3" />
          ) : <div className="grid size-[min(70vw,22rem)] place-items-center rounded-2xl border"><Loader2 className="animate-spin text-muted-foreground" /></div>}
          <p className="text-center text-sm text-muted-foreground">Покупатель сканирует QR в приложении банка. Тот же QR виден на экране покупателя.</p>
          {emulated && <p className="rounded-lg bg-warning-soft px-3 py-1 text-center text-xs">Эмулятор: QR не настоящий, оплатить можно только кнопкой ниже.</p>}
        </div>
      ) : (
        <div className="grid justify-items-center gap-2 py-4 text-center">
          <CreditCard className="size-14 text-muted-foreground" />
          <p className="font-medium">Сумма отправлена на терминал</p>
          <p className="text-sm text-muted-foreground">Покупатель прикладывает или вставляет карту. {v?.message ?? ""}</p>
        </div>
      )}
      <div className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> Ждём оплату{left != null ? ` · ${fmtCountdown(left)}` : ""}
        {attempt.netError && <span className="flex items-center gap-1 text-destructive"><AlertTriangle className="size-4" /> нет связи, продолжаем опрос</span>}
      </div>
      {emulated && v && (
        <div className="grid gap-2 sm:grid-cols-2">
          <Button className="h-12 rounded-xl" onClick={() => onEmulate("paid")}>{sbp ? "Клиент оплатил" : "Одобрить на терминале"}</Button>
          <Button variant="outline" className="h-12 rounded-xl" onClick={() => onEmulate("declined")}>Отклонить</Button>
        </div>
      )}
      <Button variant="outline" className="h-11 rounded-xl" disabled={cancelling} onClick={() => { setCancelling(true); void Promise.resolve(onCancel()).finally(() => setCancelling(false)); }}>
        {cancelling && <Loader2 className="animate-spin" />} Отменить оплату
      </Button>
      {!sbp && canManual && v && <ManualBlock open={manualOpen} setOpen={setManualOpen} rrn={manualRrn} setRrn={setManualRrn} onConfirm={onManual} />}
    </div>
  );
}

/** Запасной путь: терминал не отвечает, карту подтверждает руководитель по слипу. */
function ManualBlock({ open, setOpen, rrn, setRrn, onConfirm }: { open: boolean; setOpen: (v: boolean) => void; rrn: string; setRrn: (v: string) => void; onConfirm: () => void }) {
  if (!open) return <button type="button" className="text-sm text-muted-foreground underline underline-offset-4" onClick={() => setOpen(true)}>Терминал не отвечает? Подтвердить вручную</button>;
  return (
    <div className="grid gap-2 rounded-xl border p-3 text-sm">
      <p>Оплатите на терминале отдельно и дождитесь слипа «Одобрено». Подтверждение записывает руководитель, оно попадёт в сверку как ручное.</p>
      <Input value={rrn} onChange={(e) => setRrn(e.target.value.replace(/\D/g, "").slice(0, 20))} placeholder="RRN со слипа (по желанию)" className="h-10 rounded-lg" inputMode="numeric" />
      <Button className="h-11 rounded-xl" onClick={onConfirm}>Подтвердить вручную (нужен руководитель)</Button>
    </div>
  );
}
