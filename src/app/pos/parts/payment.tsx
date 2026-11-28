"use client";

import { useState } from "react";
import { Banknote, CreditCard, Loader2, Mail, Split } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { formatRub } from "@/lib/money";
import { normalizeContact } from "@/lib/pos/calc";
import type { CardTerminalAdapter } from "@/lib/pos/devices";
import { cn } from "@/lib/utils";
import { Numpad, inputToKop, kopToStr } from "./numpad";
import { BigButton } from "./dialogs";

export interface PayInput { cardKop: number; tenderedKop: number; cardRrn: string | null; cardAuthCode: string | null; customerContact: string | null; electronicOnly: boolean }

function quickCash(total: number): number[] {
  const out = new Set<number>([total]);
  for (const step of [10000, 50000, 100000, 200000, 500000]) {
    const v = Math.ceil(total / step) * step;
    if (v > total) out.add(v);
  }
  return [...out].sort((a, b) => a - b).slice(0, 5);
}

export function PaymentDialog({ open, totalKop, terminal, onClose, onPay, title = "Оплата", dueLabel = "К оплате", submitLabel = "Пробить чек" }: { open: boolean; totalKop: number; terminal: CardTerminalAdapter; onClose: () => void; onPay: (p: PayInput) => Promise<void>; title?: string; dueLabel?: string; submitLabel?: string }) {
  const [method, setMethod] = useState<"cash" | "card" | "mixed">("cash");
  const [cash, setCash] = useState("");
  const [cardPart, setCardPart] = useState("");
  const [field, setField] = useState<"cash" | "card">("cash");
  const [contact, setContact] = useState("");
  const [electronicOnly, setElectronicOnly] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [rrn, setRrn] = useState<{ rrn: string | null; auth: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [terminalBusy, setTerminalBusy] = useState(false);

  const cardKop = method === "card" ? totalKop : method === "mixed" ? Math.min(inputToKop(cardPart), totalKop) : 0;
  const cashDue = totalKop - cardKop;
  const tendered = cashDue > 0 ? (cash ? inputToKop(cash) : 0) : 0;
  const change = Math.max(0, tendered - cashDue);
  const cashOk = cashDue === 0 || tendered >= cashDue;
  const cardOk = cardKop === 0 || (terminal.manualConfirm ? confirmed : !!rrn);
  const contactOk = !contact.trim() || !!normalizeContact(contact);
  const canPay = cashOk && cardOk && contactOk && !busy && (method !== "mixed" || (cardKop > 0 && cardKop < totalKop));

  function reset() {
    setMethod("cash"); setCash(""); setCardPart(""); setField("cash"); setContact(""); setElectronicOnly(false); setConfirmed(false); setRrn(null);
  }
  async function runTerminal() {
    setTerminalBusy(true);
    try {
      const r = await terminal.pay(cardKop);
      if (r.approved) setRrn({ rrn: r.rrn ?? null, auth: r.authCode ?? null });
    } finally { setTerminalBusy(false); }
  }
  async function pay() {
    setBusy(true);
    try {
      await onPay({ cardKop, tenderedKop: cashDue > 0 ? (tendered || cashDue) : 0, cardRrn: rrn?.rrn ?? null, cardAuthCode: rrn?.auth ?? null, customerContact: contact.trim() || null, electronicOnly: electronicOnly && !!contact.trim() });
      reset();
    } finally { setBusy(false); }
  }

  const tabs = [
    { k: "cash" as const, label: "Наличные", icon: Banknote },
    { k: "card" as const, label: "Карта", icon: CreditCard },
    { k: "mixed" as const, label: "Смешанная", icon: Split },
  ];

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !busy) { reset(); onClose(); } }}>
      <DialogContent className="max-h-[94dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{dueLabel} <span className="num font-semibold text-foreground">{formatRub(totalKop)}</span></DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-3 gap-2">
          {tabs.map((t) => (
            <Button key={t.k} variant={method === t.k ? "default" : "outline"} className="h-12 rounded-xl text-base" onClick={() => { setMethod(t.k); setConfirmed(false); setRrn(null); setField(t.k === "mixed" ? "card" : "cash"); }}>
              <t.icon /> {t.label}
            </Button>
          ))}
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="grid content-start gap-3">
            {method === "mixed" && (
              <button type="button" onClick={() => setField("card")} className={cn("rounded-xl border px-4 py-3 text-left", field === "card" ? "border-olive ring-2 ring-olive/30" : "bg-muted/40")}>
                <div className="text-xs text-muted-foreground">Картой</div>
                <div className="num text-2xl font-semibold">{formatRub(cardKop)}</div>
              </button>
            )}
            {cashDue > 0 && (
              <button type="button" onClick={() => setField("cash")} className={cn("rounded-xl border px-4 py-3 text-left", field === "cash" ? "border-olive ring-2 ring-olive/30" : "bg-muted/40")}>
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
            {cardKop > 0 && (
              <div className="rounded-xl border p-3 text-sm">
                <div className="font-medium">Карта: {formatRub(cardKop)}</div>
                {terminal.manualConfirm ? (
                  <label className="mt-2 flex items-start gap-2">
                    <Checkbox checked={confirmed} onCheckedChange={(v) => setConfirmed(v === true)} className="mt-0.5" />
                    <span>Наберите сумму на терминале банка. Когда терминал напечатает «Одобрено», отметьте здесь.</span>
                  </label>
                ) : rrn ? (
                  <p className="mt-1 text-olive">Одобрено · RRN {rrn.rrn}</p>
                ) : (
                  <Button variant="outline" className="mt-2 h-10 w-full rounded-xl" onClick={runTerminal} disabled={terminalBusy || (method === "mixed" && cardKop === 0)}>
                    {terminalBusy && <Loader2 className="animate-spin" />} Провести на терминале · {terminal.title}
                  </Button>
                )}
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
            ) : method === "mixed" ? (
              <Numpad value={cardPart} onChange={setCardPart} decimals={2} maxLength={8} />
            ) : (
              <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">Оплата картой на всю сумму. Сдачи нет.</p>
            )}
          </div>
        </div>
        <BigButton className="h-14 text-lg" disabled={!canPay} onClick={pay}>
          {busy && <Loader2 className="animate-spin" />} {submitLabel} · {formatRub(totalKop)}
        </BigButton>
      </DialogContent>
    </Dialog>
  );
}
