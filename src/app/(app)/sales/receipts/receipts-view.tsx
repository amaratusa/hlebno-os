"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Plus, Receipt } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState, PageHeader, Pill, Section } from "@/components/kit/page";
import { DataTable } from "@/components/kit/data-table";
import { ImportDialog } from "@/components/kit/import-dialog";
import { ExportMenu } from "@/components/kit/export-menu";
import { PeriodPicker } from "@/components/kit/period-picker";
import { useConfirm } from "@/components/kit/confirm";
import { LinesEditor, lineAmount, newLine, parseQty, type EditLine } from "@/components/kit/lines-editor";
import { api, ApiError } from "@/lib/api-client";
import { formatRub, parseRubles } from "@/lib/money";
import { formatDateTime } from "@/lib/dates";
import { options, PAYMENT_METHOD_LABELS, SALE_SOURCE_LABELS } from "@/lib/labels";

type Opt = { value: string; label: string };
interface Row {
  id: string; outletId: string; receiptNo: string | null; soldAt: string; totalKop: number; discountKop: number; paymentMethod: keyof typeof PAYMENT_METHOD_LABELS; isReturn: boolean;
  source: keyof typeof SALE_SOURCE_LABELS; outlet: { name: string }; lines: { name: string; qtyMilli: number; amountKop: number }[];
}

export function ReceiptsView({ rows, period, outlets, products, canEdit }: { rows: Row[]; period: { from: string; to: string }; outlets: Opt[]; products: (Opt & { priceKop: number | null; unit: string })[]; canEdit: boolean }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<Row | null>(null);
  const total = rows.reduce((s, r) => s + (r.isReturn ? -r.totalKop : r.totalKop), 0);
  return (
    <>
      <PageHeader
        title="Чеки"
        description={`Записей: ${rows.length} · итого ${formatRub(total)} (с учётом возвратов). Повторная загрузка того же отчёта не создаёт дублей.`}
        actions={
          <>
            <PeriodPicker from={period.from} to={period.to} />
            <ExportMenu kind="sales" params={period} />
            {canEdit && outlets.length > 0 && (
              <ImportDialog title="Импорт отчёта кассы" url="/sales/import" select={{ name: "outletId", label: "Точка", options: outlets }}
                description="CSV или Excel из кассы (iiko, Saby, Эвотор и др.). Колонки: дата/время, номер чека, товар, количество, сумма, скидка, оплата, возврат. Строки одного чека объединяются." />
            )}
            {canEdit && outlets.length > 0 && <Button size="sm" onClick={() => setOpen(true)}><Plus /> Продажа</Button>}
          </>
        }
      />
      <Section>
        <DataTable
          rows={rows}
          search={(r) => `${r.receiptNo ?? ""} ${r.lines.map((l) => l.name).join(" ")}`}
          searchPlaceholder="Номер чека или товар"
          filters={[
            { key: "o", label: "Точка", options: outlets, get: (r) => r.outletId },
            { key: "p", label: "Оплата", options: options(PAYMENT_METHOD_LABELS), get: (r) => r.paymentMethod },
            { key: "s", label: "Источник", options: options(SALE_SOURCE_LABELS), get: (r) => r.source },
          ]}
          initialSort={{ key: "at", dir: "desc" }}
          actions={[{ label: "Открыть чек", onSelect: setSelected }, ...(canEdit ? [{ label: "Удалить", destructive: true, hidden: (r: Row) => r.source === "POS", onSelect: async (r: Row) => {
            if (!(await confirm({ title: "Удалить продажу?", description: "Используйте для исправления ошибочного ввода или импорта.", confirmLabel: "Удалить", destructive: true }))) return;
            await api("DELETE", `/sales/${r.id}`); toast.success("Удалено"); router.refresh();
          } }] : [])]}
          empty={<EmptyState icon={<Receipt />} title="Чеков за период нет" description={outlets.length ? "Загрузите отчёт кассы или внесите продажу вручную." : "Сначала создайте точку продаж в настройках."} />}
          columns={[
            { key: "at", header: "Время", sort: (r) => r.soldAt, cell: (r) => <span className="num">{formatDateTime(r.soldAt)}</span> },
            { key: "no", header: "Чек", hideSm: true, cell: (r) => <span className="num text-muted-foreground">{r.receiptNo ?? "—"}</span> },
            { key: "items", header: "Позиции", cell: (r) => (
              <div className="min-w-0 max-w-[360px]">
                <button type="button" className="block max-w-[180px] truncate text-left font-medium hover:underline sm:max-w-[360px]" onClick={() => setSelected(r)}>
                  {r.receiptNo && <span className="mr-1.5 whitespace-nowrap text-muted-foreground md:hidden">№{r.receiptNo}</span>}
                  {r.lines.map((l) => l.name).join(", ") || "Открыть чек"}
                </button>
                <div className="truncate text-xs text-muted-foreground">{r.outlet.name} · {SALE_SOURCE_LABELS[r.source]}</div>
              </div>
            ) },
            { key: "pay", header: "Оплата", hideSm: true, cell: (r) => <span className="text-muted-foreground">{PAYMENT_METHOD_LABELS[r.paymentMethod]}</span> },
            { key: "sum", header: "Сумма", align: "right", sort: (r) => r.totalKop, cell: (r) => (
              <span className="num">{r.isReturn && <Pill tone="danger" className="mr-1.5">возврат</Pill>}{formatRub(r.isReturn ? -r.totalKop : r.totalKop)}</span>
            ) },
          ]}
        />
      </Section>
      <Dialog open={selected !== null} onOpenChange={(next) => { if (!next) setSelected(null); }}>
        {selected && (
          <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>{selected.isReturn ? "Возврат" : "Чек"}{selected.receiptNo ? ` №${selected.receiptNo}` : ""}</DialogTitle>
              <DialogDescription>{formatDateTime(selected.soldAt)} · {selected.outlet.name} · {SALE_SOURCE_LABELS[selected.source]}</DialogDescription>
            </DialogHeader>
            <div className="space-y-3">
              {selected.lines.length ? (
                <ul className="divide-y rounded-lg border px-3">
                  {selected.lines.map((line, i) => (
                    <li key={i} className="flex items-start justify-between gap-3 py-2.5 text-sm">
                      <span className="min-w-0 break-words">{line.name}<span className="block text-xs text-muted-foreground">Кол-во: {(line.qtyMilli / 1000).toLocaleString("ru-RU", { maximumFractionDigits: 3 })}</span></span>
                      <span className="num shrink-0">{formatRub(line.amountKop)}</span>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-muted-foreground">Позиции не указаны.</p>}
              {selected.discountKop > 0 && <div className="flex justify-between gap-3 text-sm text-muted-foreground"><span>Скидка</span><span>{formatRub(selected.discountKop)}</span></div>}
              <div className="flex justify-between gap-3 text-sm"><span>{PAYMENT_METHOD_LABELS[selected.paymentMethod]}</span><strong className="num">{formatRub(selected.isReturn ? -selected.totalKop : selected.totalKop)}</strong></div>
            </div>
            <DialogFooter><Button variant="outline" onClick={() => setSelected(null)}>Закрыть</Button></DialogFooter>
          </DialogContent>
        )}
      </Dialog>
      <SaleDialog open={open} onOpenChange={setOpen} outlets={outlets} products={products} />
    </>
  );
}

function SaleDialog({ open, onOpenChange, outlets, products }: { open: boolean; onOpenChange: (o: boolean) => void; outlets: Opt[]; products: (Opt & { priceKop: number | null; unit: string })[] }) {
  const router = useRouter();
  const nowLocal = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
  const [outlet, setOutlet] = useState(outlets[0]?.value ?? "");
  const [at, setAt] = useState(nowLocal);
  const [pay, setPay] = useState("CARD");
  const [ret, setRet] = useState(false);
  const [receipt, setReceipt] = useState("");
  const [discount, setDiscount] = useState("");
  const [lines, setLines] = useState<EditLine[]>([newLine()]);
  const [busy, setBusy] = useState(false);
  const sum = lines.reduce((s, l) => s + lineAmount(l), 0);
  const disc = parseRubles(discount || "0") ?? 0;

  async function submit() {
    const out = [];
    for (const l of lines) {
      const q = parseQty(l.qty);
      const name = l.ref ? products.find((p) => p.value === l.ref)?.label ?? l.name : l.name.trim();
      if (!name || !q) return toast.error("Заполните позицию и количество в каждой строке");
      out.push({ productId: l.ref || null, name, qtyMilli: q, amountKop: lineAmount(l) });
    }
    setBusy(true);
    try {
      await api("POST", "/sales", { outletId: outlet, receiptNo: receipt || null, soldAt: new Date(at).toISOString(), totalKop: Math.max(0, sum - disc), discountKop: disc, paymentMethod: pay, isReturn: ret, lines: out });
      toast.success("Продажа сохранена");
      onOpenChange(false);
      setLines([newLine()]);
      router.refresh();
    } catch (e) { toast.error(e instanceof ApiError ? e.message : "Ошибка"); } finally { setBusy(false); }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader><DialogTitle>Продажа вручную</DialogTitle><DialogDescription>Для точек без интеграции с кассой. Себестоимость позиций подтянется из ассортимента.</DialogDescription></DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5"><Label>Точка</Label>
            <Select value={outlet} onValueChange={setOutlet}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{outlets.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent></Select>
          </div>
          <div className="grid gap-1.5"><Label htmlFor="s-at">Дата и время</Label><Input id="s-at" type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} /></div>
          <div className="grid gap-1.5"><Label>Оплата</Label>
            <Select value={pay} onValueChange={setPay}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{options(PAYMENT_METHOD_LABELS).map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent></Select>
          </div>
          <div className="grid gap-1.5"><Label htmlFor="s-no">Номер чека</Label><Input id="s-no" value={receipt} onChange={(e) => setReceipt(e.target.value)} /></div>
          <LinesEditor lines={lines} onChange={setLines} options={products} allowFree priceLabel="Цена" />
          <div className="grid gap-1.5"><Label htmlFor="s-d">Скидка на чек, ₽</Label><Input id="s-d" className="num" inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)} /></div>
          <label className="flex items-center gap-2 self-end pb-2 text-sm"><Checkbox checked={ret} onCheckedChange={(v) => setRet(!!v)} /> Это возврат</label>
        </div>
        <DialogFooter>
          <span className="mr-auto self-center text-sm">К оплате: <b className="num">{formatRub(Math.max(0, sum - disc))}</b></span>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Отмена</Button>
          <Button disabled={busy || !outlet} onClick={submit}>{busy && <Loader2 className="animate-spin" />} Сохранить</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
