"use client";

import { useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, Trash2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Pill } from "@/components/kit/page";
import { useConfirm } from "@/components/kit/confirm";
import { Attachments } from "@/components/kit/attachments";
import { PAYMENT_TONE } from "@/components/kit/tones";
import { PAYMENT_STATUS_LABELS } from "@/lib/labels";
import { formatDate, todayMsk } from "@/lib/dates";
import { formatRub, parseRubles } from "@/lib/money";
import { api, ApiError } from "@/lib/api-client";
import type { getProject } from "@/server/services/opening";

type Item = Awaited<ReturnType<typeof getProject>>["items"][number];
type Att = Awaited<ReturnType<typeof getProject>>["attachments"];

export function PaymentsDialog({ item, onClose, accounts, perms, attachments, onChanged }: {
  item: Item | null;
  onClose: () => void;
  accounts: { value: string; label: string }[];
  perms: { edit: boolean; confirm: boolean; finance: boolean };
  attachments: Att;
  onChanged: () => void;
}) {
  const confirm = useConfirm();
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(todayMsk());
  const [confirmed, setConfirmed] = useState(false);
  const [accountId, setAccountId] = useState("");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  if (!item) return null;
  const f = item.figures;

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const kop = parseRubles(amount);
    if (!kop || kop <= 0) return toast.error("Введите сумму оплаты");
    setBusy(true);
    try {
      await api("POST", `/budget-items/${item!.id}/payments`, { amountKop: kop, paidAt: date, confirmed, accountId: confirmed && accountId ? accountId : null, comment: comment || null });
      toast.success(confirmed ? "Оплата добавлена и подтверждена" : "Оплата добавлена — ожидает подтверждения");
      setAmount(""); setComment(""); setConfirmed(false); setAccountId("");
      onChanged();
      onClose();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Ошибка");
    } finally {
      setBusy(false);
    }
  }

  async function confirmPayment(id: string) {
    let acc: string | null = null;
    if (accounts.length && perms.finance) acc = accountId || null;
    try {
      await api("POST", `/budget-payments/${id}/confirm`, { accountId: acc });
      toast.success("Оплата подтверждена");
      onChanged();
      onClose();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Ошибка");
    }
  }

  return (
    <Dialog open={!!item} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{item.name}</DialogTitle>
          <DialogDescription>{item.category.name}{item.comment ? ` · ${item.comment}` : ""}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-3 gap-2 rounded-lg bg-muted/50 p-3 text-xs">
          <div><div className="text-muted-foreground">План</div><div className="num text-sm font-semibold">{formatRub(f.planned)}</div></div>
          <div><div className="text-muted-foreground">Оплачено</div><div className="num text-sm font-semibold">{formatRub(f.paid)}</div></div>
          <div><div className="text-muted-foreground">Остаток</div><div className="num text-sm font-semibold">{formatRub(f.remaining)}</div></div>
          <div className="col-span-3"><Pill tone={PAYMENT_TONE[f.paymentStatus]}>{PAYMENT_STATUS_LABELS[f.paymentStatus]}</Pill>{item.actualCostKop !== null && <span className="ml-2 text-muted-foreground">по документу {formatRub(item.actualCostKop)}</span>}</div>
        </div>

        <div>
          <div className="mb-1 text-xs font-medium text-muted-foreground">Оплаты</div>
          {item.payments.length === 0 ? (
            <p className="text-sm text-muted-foreground">Оплат не было.</p>
          ) : (
            <ul className="divide-y rounded-lg border">
              {item.payments.map((p) => (
                <li key={p.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                  <span className="num w-20 text-xs text-muted-foreground">{formatDate(p.paidAt)}</span>
                  <span className="num font-medium">{formatRub(p.amountKop)}</span>
                  {p.confirmed ? <Pill tone="olive"><CheckCircle2 className="size-3" /> подтверждена</Pill> : <Pill tone="warning">не подтверждена</Pill>}
                  {p.transactionId && <span className="text-xs text-muted-foreground">в финансах</span>}
                  <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{p.comment}</span>
                  {!p.confirmed && perms.confirm && <Button size="xs" variant="outline" onClick={() => confirmPayment(p.id)}>Подтвердить</Button>}
                  {(p.confirmed ? perms.confirm : perms.edit) && !p.transactionId && (
                    <Button size="icon-xs" variant="ghost" aria-label="Удалить оплату"
                      onClick={async () => {
                        if (!(await confirm({ title: "Удалить оплату?", confirmLabel: "Удалить", destructive: true }))) return;
                        try { await api("DELETE", `/budget-payments/${p.id}`); toast.success("Оплата удалена"); onChanged(); onClose(); } catch (e) { toast.error(e instanceof ApiError ? e.message : "Ошибка"); }
                      }}>
                      <Trash2 />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        {perms.edit && (
          <form onSubmit={add} className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2">
            <div className="text-xs font-medium sm:col-span-2">Добавить оплату</div>
            <div className="grid gap-1.5"><Label htmlFor="pay-amount">Сумма</Label><Input id="pay-amount" inputMode="decimal" className="num" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0" /></div>
            <div className="grid gap-1.5"><Label htmlFor="pay-date">Дата</Label><Input id="pay-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
            <div className="grid gap-1.5 sm:col-span-2"><Label htmlFor="pay-comment">Комментарий</Label><Input id="pay-comment" value={comment} onChange={(e) => setComment(e.target.value)} placeholder="№ платёжки, счёт" /></div>
            {perms.confirm && (
              <label className="flex items-center gap-2 text-sm sm:col-span-2"><Checkbox checked={confirmed} onCheckedChange={(c) => setConfirmed(c === true)} /> Оплата подтверждена документом</label>
            )}
            {(confirmed || item.payments.some((p) => !p.confirmed)) && perms.finance && accounts.length > 0 && (
              <div className="grid gap-1.5 sm:col-span-2">
                <Label>Провести в «Финансах» со счёта (необязательно)</Label>
                <Select value={accountId || "__none"} onValueChange={(v) => setAccountId(v === "__none" ? "" : v)}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none">Не проводить</SelectItem>
                    {accounts.map((a) => <SelectItem key={a.value} value={a.value}>{a.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="sm:col-span-2"><Button type="submit" size="sm" disabled={busy}>Добавить</Button></div>
          </form>
        )}

        <div>
          <div className="mb-1 text-xs font-medium text-muted-foreground">Документы позиции</div>
          <div className="rounded-lg border">
            <Attachments entityType="budgetItem" entityId={item.id} items={attachments} canEdit={perms.edit} onChanged={() => { onChanged(); onClose(); }} />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
