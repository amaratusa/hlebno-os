"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeft, Ban, Check, PackageCheck, Pencil, RotateCcw, Send, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PageHeader, Pill, Section } from "@/components/kit/page";
import { Attachments } from "@/components/kit/attachments";
import { useConfirm } from "@/components/kit/confirm";
import { api, ApiError } from "@/lib/api-client";
import { formatRub } from "@/lib/money";
import { formatDate, formatDateTime, todayMsk } from "@/lib/dates";
import { formatQty, PURCHASE_STATUS_LABELS } from "@/lib/labels";
import { PO_TONE } from "../labels";
import { PurchaseOrderForm } from "../order-form";
import type { LineOption } from "@/components/kit/lines-editor";

type Opt = { value: string; label: string };
interface Po {
  id: string; number: number; legalEntityId: string; supplierId: string; warehouseId: string; date: string; expectedDate: string | null; comment: string | null;
  status: keyof typeof PURCHASE_STATUS_LABELS; approvedAt: string | null; sentAt: string | null; receivedAt: string | null; totalKop: number;
  supplier: { name: string; email: string | null; phone: string | null }; warehouse: { name: string };
  lines: { id: string; itemId: string; qtyMilli: number; priceKop: number; receivedMilli: number; item: { name: string; unit: string } }[];
}

export function PurchaseOrderView({ po, attachments, opts, perms }: {
  po: Po; attachments: { id: string; fileName: string; sizeBytes: number; mimeType: string; createdAt: string }[];
  opts: { entities: Opt[]; suppliers: Opt[]; warehouses: (Opt & { legalEntityId: string })[]; items: LineOption[]; accounts: Opt[] };
  perms: { edit: boolean; approve: boolean; receive: boolean; expense: boolean; notify?: boolean };
}) {
  const router = useRouter();
  const confirm = useConfirm();
  const [editing, setEditing] = useState(false);
  const [receiving, setReceiving] = useState(false);
  const [notifying, setNotifying] = useState(false);
  async function notify() {
    if (!(await confirm({ title: "Уведомить согласующих в Telegram?", description: "Бот отправит номер и ссылку только сотрудникам с правом согласования и привязанным Telegram. Статус заявки не изменится.", confirmLabel: "Уведомить" }))) return;
    setNotifying(true);
    try {
      const r = await api<{ eligible: number; sent: number; alreadyRequested: number; failed: number; uncertain: number }>("POST", `/purchase-orders/${po.id}/telegram-review`);
      if (r.sent) toast.success(`Уведомлений отправлено: ${r.sent}`);
      if (!r.eligible) toast.info("Нет согласующих с привязанным Telegram");
      else if (!r.sent && r.alreadyRequested && !r.failed && !r.uncertain) toast.info("Повторное уведомление не отправлено. Заявка доступна в /pending.");
      if (r.failed) toast.error("Часть уведомлений не доставлена. Можно повторить отправку.");
      if (r.uncertain) toast.warning("Не удалось подтвердить доставку части уведомлений. Заявка доступна в /pending.");
    } catch (e) { toast.error(e instanceof Error ? e.message : "Ошибка Telegram"); }
    finally { setNotifying(false); }
  }
  const act = async (action: string, msg: string) => {
    try { await api("POST", `/purchase-orders/${po.id}/${action}`); toast.success(msg); router.refresh(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Ошибка"); }
  };
  const s = po.status;

  return (
    <>
      <Link href="/purchasing" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> Закупки</Link>
      <PageHeader
        title={`Заявка №${po.number}`}
        eyebrow={<Pill tone={PO_TONE[s]}>{PURCHASE_STATUS_LABELS[s]}</Pill>}
        description={`${po.supplier.name} · ${po.warehouse.name} · от ${formatDate(po.date)}${po.expectedDate ? ` · поставка ${formatDate(po.expectedDate)}` : ""}`}
        actions={
          <>
            {s === "DRAFT" && perms.edit && !editing && <Button size="sm" variant="outline" onClick={() => setEditing(true)}><Pencil /> Изменить</Button>}
            {s === "DRAFT" && perms.edit && <Button size="sm" variant="outline" onClick={async () => {
              if (!(await confirm({ title: "Удалить черновик заявки?", confirmLabel: "Удалить", destructive: true }))) return;
              await api("DELETE", `/purchase-orders/${po.id}`); toast.success("Заявка удалена"); router.push("/purchasing");
            }}><Trash2 /> Удалить</Button>}
            {s === "DRAFT" && perms.notify && <Button size="sm" variant="outline" disabled={notifying} onClick={notify}><Send /> На согласование в Telegram</Button>}
            {s === "DRAFT" && perms.approve && <Button size="sm" onClick={() => act("approve", "Заявка подтверждена")}><Check /> Подтвердить</Button>}
            {s === "APPROVED" && perms.approve && <Button size="sm" variant="outline" onClick={() => act("send", "Отмечено: отправлена поставщику")}><Send /> Отправлена</Button>}
            {(s === "APPROVED" || s === "SENT") && perms.receive && <Button size="sm" onClick={() => setReceiving(true)}><PackageCheck /> Приёмка</Button>}
            {["DRAFT", "APPROVED", "SENT"].includes(s) && perms.edit && <Button size="sm" variant="ghost" onClick={async () => {
              if (await confirm({ title: "Отменить заявку?", confirmLabel: "Отменить заявку", destructive: true })) act("cancel", "Заявка отменена");
            }}><Ban /> Отменить</Button>}
            {s === "CANCELLED" && perms.edit && <Button size="sm" variant="outline" onClick={() => act("reopen", "Возвращена в черновик")}><RotateCcw /> В черновик</Button>}
          </>
        }
      />
      {editing ? (
        <PurchaseOrderForm initial={{ ...po, lines: po.lines }} entities={opts.entities} suppliers={opts.suppliers} warehouses={opts.warehouses} items={opts.items} onDone={() => setEditing(false)} />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
          <Section title="Позиции" description={`Итого: ${formatRub(po.totalKop)}`}>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-xs text-muted-foreground"><tr className="border-b">
                  <th className="px-3 py-2 text-left font-medium">Позиция</th>
                  <th className="px-3 py-2 text-right font-medium">Кол-во</th>
                  <th className="hidden px-3 py-2 text-right font-medium sm:table-cell">Цена</th>
                  <th className="px-3 py-2 text-right font-medium">Сумма</th>
                  <th className="hidden px-3 py-2 text-right font-medium sm:table-cell">Принято</th>
                </tr></thead>
                <tbody>
                  {po.lines.map((l) => (
                    <tr key={l.id} className="border-b last:border-0">
                      <td className="px-3 py-2">{l.item.name}</td>
                      <td className="num px-3 py-2 text-right">{formatQty(l.qtyMilli, l.item.unit)}</td>
                      <td className="num hidden px-3 py-2 text-right sm:table-cell">{formatRub(l.priceKop)}</td>
                      <td className="num px-3 py-2 text-right">{formatRub(Math.round((l.qtyMilli * l.priceKop) / 1000))}</td>
                      <td className="num hidden px-3 py-2 text-right sm:table-cell">{l.receivedMilli ? formatQty(l.receivedMilli, l.item.unit) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
          <div className="space-y-4">
            <Section padded title="Поставщик">
              <div className="space-y-1 text-sm">
                <Link href={`/suppliers/${po.supplierId}`} className="font-medium hover:underline">{po.supplier.name}</Link>
                {po.supplier.phone && <div className="text-muted-foreground">{po.supplier.phone}</div>}
                {po.supplier.email && <div className="text-muted-foreground">{po.supplier.email}</div>}
              </div>
              {po.comment && <p className="mt-3 border-t pt-3 text-sm">{po.comment}</p>}
              <ul className="mt-3 space-y-1 border-t pt-3 text-xs text-muted-foreground">
                {po.approvedAt && <li>Подтверждена: {formatDateTime(po.approvedAt)}</li>}
                {po.sentAt && <li>Отправлена: {formatDateTime(po.sentAt)}</li>}
                {po.receivedAt && <li>Принята: {formatDateTime(po.receivedAt)}</li>}
              </ul>
            </Section>
            <Section padded title="Документы" description="Счёт, накладная, УПД, сертификаты.">
              <Attachments entityType="purchaseOrder" entityId={po.id} items={attachments} canEdit={perms.edit || perms.receive} />
            </Section>
          </div>
        </div>
      )}
      <ReceiveDialog key={po.lines.map(l => l.receivedMilli).join(":")} po={po} open={receiving} onOpenChange={setReceiving} accounts={opts.accounts} canExpense={perms.expense} />
    </>
  );
}

function ReceiveDialog({ po, open, onOpenChange, accounts, canExpense }: { po: Po; open: boolean; onOpenChange: (o: boolean) => void; accounts: Opt[]; canExpense: boolean }) {
  const router = useRouter();
  const [date, setDate] = useState(todayMsk());
  const [rows, setRows] = useState(() => po.lines.map((l) => ({ lineId: l.id, qty: String(Math.max(0, l.qtyMilli - l.receivedMilli) / 1000).replace(".", ","), batch: "", expiry: "" })));
  const [expense, setExpense] = useState(false);
  const [account, setAccount] = useState(accounts[0]?.value ?? "");
  const [busy, setBusy] = useState(false);
  const set = (i: number, p: Partial<(typeof rows)[number]>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...p } : x)));

  async function submit() {
    const lines = [];
    for (const r of rows) {
      const n = Number(r.qty.replace(/\s/g, "").replace(",", "."));
      if (!Number.isFinite(n) || n < 0) return toast.error("Некорректное количество");
      lines.push({ lineId: r.lineId, qtyMilli: Math.round(n * 1000), batchCode: r.batch || null, expiryDate: r.expiry || null });
    }
    setBusy(true);
    try {
      const r = await api<{ status: string }>("POST", `/purchase-orders/${po.id}/receive`, { date, lines, createExpense: expense, accountId: expense ? account : null });
      toast.success(r.status === "RECEIVED" ? "Заявка принята, остатки обновлены" : "Часть принята. Остаток заявки можно принять позже.");
      onOpenChange(false);
      router.refresh();
    } catch (e) { toast.error(e instanceof ApiError ? e.message : "Ошибка"); } finally { setBusy(false); }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Приёмка по заявке №{po.number}</DialogTitle>
          <DialogDescription>Укажите фактически принятое количество. Цена из заявки станет учётной ценой позиции.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5"><Label htmlFor="rc-date">Дата приёмки</Label><Input id="rc-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-44" /></div>
        <div className="space-y-2">
          {po.lines.map((l, i) => (
            <div key={l.id} className="grid gap-2 rounded-lg border p-2 sm:grid-cols-[1fr_90px_110px_140px] sm:items-center">
              <div className="text-sm">{l.item.name}<div className="text-xs text-muted-foreground">заказано {formatQty(l.qtyMilli, l.item.unit)}</div></div>
              <Input className="num" inputMode="decimal" aria-label="Принято" value={rows[i].qty} onChange={(e) => set(i, { qty: e.target.value })} />
              <Input placeholder="Партия" aria-label="Партия" value={rows[i].batch} onChange={(e) => set(i, { batch: e.target.value })} />
              <Input type="date" aria-label="Годен до" title="Годен до" value={rows[i].expiry} onChange={(e) => set(i, { expiry: e.target.value })} />
            </div>
          ))}
        </div>
        {canExpense && (
          <div className="space-y-2 rounded-lg border p-3">
            <label className="flex items-center gap-2 text-sm"><Checkbox checked={expense} onCheckedChange={(v) => setExpense(!!v)} /> Создать плановый расход на оплату поставщику</label>
            {expense && (
              <Select value={account} onValueChange={setAccount}>
                <SelectTrigger className="w-full" aria-label="Счёт"><SelectValue placeholder="Счёт оплаты" /></SelectTrigger>
                <SelectContent>{accounts.map((a) => <SelectItem key={a.value} value={a.value}>{a.label}</SelectItem>)}</SelectContent>
              </Select>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Отмена</Button>
          <Button disabled={busy} onClick={submit}><PackageCheck /> Провести приёмку</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
