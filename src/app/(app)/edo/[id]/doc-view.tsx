"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, ArrowLeft, Ban, CheckCircle2, Download, HelpCircle, PackageCheck, PenLine, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PageHeader, Pill, Section } from "@/components/kit/page";
import { api } from "@/lib/api-client";
import { formatRub } from "@/lib/money";
import { formatDate, formatDateTime } from "@/lib/dates";
import { EDO_OPERATOR_LABELS, EDO_STATUS_LABELS, formatQty } from "@/lib/labels";
import { EDO_TONE } from "../labels";
import { EmulatorBanner } from "../emulator-banner";

interface Line {
  id: string; lineNo: number; name: string; code: string | null; unit: string; qtyMilli: number; priceKop: number; netKop: number; vatRate: string; vatKop: number; totalKop: number;
  markingCodes: string[]; stockItemId: string | null; stockItem: { id: string; name: string; unit: string } | null;
}
interface Doc {
  id: string; operator: keyof typeof EDO_OPERATOR_LABELS; number: string; docDate: string; sellerName: string; sellerInn: string | null; sellerKpp: string | null; buyerName: string; buyerInn: string | null;
  totalNetKop: number; vatKop: number; totalKop: number; status: keyof typeof EDO_STATUS_LABELS; statusNote: string | null; decidedAt: string | null; receivedAt: string | null; receivedFromOperatorAt: string | null;
  purchaseOrderId: string | null; supplierId: string | null; outletId: string | null; emulated: boolean;
  lines: Line[]; supplier: { id: string; name: string } | null; outlet: { id: string; name: string } | null; legalEntity: { name: string }; purchaseOrder: { id: string; number: number; warehouseId: string; status: string } | null;
}
interface Data {
  doc: Doc; emulated: boolean; vatInCost: boolean; manualDecision: boolean;
  discrepancies: { kind: string; message: string; blocking: boolean; lineNo?: number }[];
  items: { id: string; name: string; unit: string }[];
  candidates: { id: string; number: number; date: string; status: string; warehouse: string; totalKop: number }[];
  suggestions: Record<string, { id: string; name: string; unit: string }[]>;
  warehouses: { id: string; name: string; outletId: string | null }[];
  can: { edit: boolean; sign: boolean; receive: boolean; createSupplier: boolean; createItem: boolean };
}

export function EdoDocView({ data }: { data: Data }) {
  const { doc, can } = data;
  const router = useRouter();
  const [dialog, setDialog] = useState<null | "receipt" | "sign" | "reject" | "clarify">(null);
  const [mapLine, setMapLine] = useState<Line | null>(null);
  const [busy, setBusy] = useState(false);
  const blocking = data.discrepancies.filter((d) => d.blocking);
  const soft = data.discrepancies.filter((d) => !d.blocking);

  const call = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try { await fn(); toast.success(ok); router.refresh(); return true; } catch (e) { toast.error(e instanceof Error ? e.message : "Ошибка"); return false; } finally { setBusy(false); }
  };
  const patch = (body: object, ok: string) => call(() => api("PATCH", `/edo/documents/${doc.id}`, body), ok);
  const decided = doc.status === "ACCEPTED" || doc.status === "REJECTED";

  return (
    <>
      <Link href="/edo" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> ЭДО</Link>
      <PageHeader
        title={`УПД № ${doc.number}`}
        eyebrow={<span className="flex items-center gap-2"><Pill tone={EDO_TONE[doc.status]}>{EDO_STATUS_LABELS[doc.status]}</Pill>{doc.emulated && decided && <span className="text-[10px] uppercase tracking-wide text-muted-foreground">эмуляция</span>}</span>}
        description={`${doc.supplier?.name ?? doc.sellerName} · от ${formatDate(doc.docDate)} · ${EDO_OPERATOR_LABELS[doc.operator]}`}
        actions={
          <>
            <Button size="sm" variant="outline" asChild><a href={`/api/v1/edo/documents/${doc.id}/xml`}><Download /> XML</a></Button>
            {can.receive && <Button size="sm" variant={doc.receivedAt ? "outline" : "default"} disabled={busy} onClick={() => setDialog("receipt")}><PackageCheck /> Принять на склад</Button>}
            {can.sign && <Button size="sm" disabled={busy} onClick={() => setDialog("sign")}><PenLine /> {data.manualDecision ? "Отметить принятым" : "Подписать"}</Button>}
            {can.sign && <Button size="sm" variant="outline" disabled={busy} onClick={() => setDialog("clarify")}><HelpCircle /> Уточнение</Button>}
            {can.sign && <Button size="sm" variant="ghost" disabled={busy} onClick={() => setDialog("reject")}><Ban /> Отклонить</Button>}
          </>
        }
      />
      {data.emulated && <EmulatorBanner detail="Подпись и статусы этого документа учебные: КЭП не используется, оператору и поставщику ничего не уходит." />}
      {data.manualDecision && <EmulatorBanner detail="Файл загружен вручную: решение отмечается только здесь, подписать документ нужно у оператора ЭДО самостоятельно." />}
      {doc.statusNote && <p className="mb-4 rounded-lg border bg-muted/40 px-3 py-2 text-sm"><span className="text-muted-foreground">Комментарий: </span>{doc.statusNote}</p>}

      {(blocking.length > 0 || soft.length > 0) && (
        <Section padded className="mb-4" title={blocking.length ? "Нужно разобрать перед приёмкой" : "Расхождения и замечания"}>
          <ul className="space-y-1.5 text-sm">
            {[...blocking, ...soft].map((d, i) => (
              <li key={i} className="flex items-start gap-2"><AlertTriangle className={`mt-0.5 size-4 shrink-0 ${d.blocking ? "text-destructive" : "text-warning-foreground"}`} aria-hidden /><span>{d.message}</span></li>
            ))}
          </ul>
        </Section>
      )}

      <div className="grid gap-4 lg:grid-cols-[1.7fr_1fr]">
        <Section title="Позиции" description={`Итого: ${formatRub(doc.totalKop)}${doc.vatKop ? ` · в т. ч. НДС ${formatRub(doc.vatKop)}` : " · без НДС"}`}>
          <ul className="divide-y">
            {doc.lines.map((l) => (
              <li key={l.id} className="px-3 py-3 text-sm">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-medium">{l.name}</div>
                    <div className="mt-0.5 text-xs text-muted-foreground num">{formatQty(l.qtyMilli, l.unit)} × {formatRub(l.priceKop)} · НДС {l.vatRate}{l.code ? ` · код ${l.code}` : ""}{l.markingCodes.length ? ` · КИЗ: ${l.markingCodes.length}` : ""}</div>
                  </div>
                  <div className="num shrink-0 text-right font-medium">{formatRub(l.totalKop)}</div>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                  {l.stockItem ? <Pill tone="olive">Склад: {l.stockItem.name}</Pill> : <Pill tone="warning">Не сопоставлено</Pill>}
                  {can.edit && !doc.receivedAt && <Button size="xs" variant="outline" onClick={() => setMapLine(l)}>{l.stockItem ? "Изменить" : "Сопоставить"}</Button>}
                </div>
              </li>
            ))}
          </ul>
        </Section>

        <div className="space-y-4">
          <Section padded title="Связи">
            <dl className="space-y-3 text-sm">
              <div><dt className="text-xs text-muted-foreground">Поставщик в УПД</dt><dd>{doc.sellerName}<span className="block text-xs text-muted-foreground num">ИНН {doc.sellerInn ?? "—"}{doc.sellerKpp ? ` / КПП ${doc.sellerKpp}` : ""}</span></dd></div>
              <div><dt className="text-xs text-muted-foreground">Поставщик в справочнике</dt>
                <dd>{doc.supplier ? <Link href={`/suppliers/${doc.supplier.id}`} className="hover:underline">{doc.supplier.name}</Link> : <span className="text-muted-foreground">не найден по ИНН</span>}
                  {!doc.supplier && can.createSupplier && can.edit && <Button size="xs" variant="outline" className="ml-2" disabled={busy} onClick={() => patch({ createSupplier: true }, "Поставщик создан")}><Plus /> Создать</Button>}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Покупатель</dt><dd>{doc.legalEntity.name}</dd></div>
              <div><dt className="mb-1 text-xs text-muted-foreground">Заявка поставщику</dt>
                <dd>{can.edit && !doc.receivedAt ? (
                  <Select value={doc.purchaseOrderId ?? "none"} onValueChange={(v) => patch({ purchaseOrderId: v === "none" ? null : v }, "Заявка обновлена")}>
                    <SelectTrigger className="w-full" aria-label="Заявка"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Без заявки</SelectItem>
                      {data.candidates.map((o) => <SelectItem key={o.id} value={o.id}>№{o.number} · {formatDate(o.date)} · {formatRub(o.totalKop)}</SelectItem>)}
                    </SelectContent>
                  </Select>
                ) : doc.purchaseOrder ? <Link href={`/purchasing/${doc.purchaseOrder.id}`} className="hover:underline">№{doc.purchaseOrder.number}</Link> : <span className="text-muted-foreground">без заявки</span>}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Точка</dt><dd>{doc.outlet?.name ?? <span className="text-muted-foreground">не определена</span>}</dd></div>
            </dl>
            <ul className="mt-3 space-y-1 border-t pt-3 text-xs text-muted-foreground">
              {doc.receivedFromOperatorAt && <li>Получен: {formatDateTime(doc.receivedFromOperatorAt)}</li>}
              {doc.receivedAt && <li>Принят на склад: {formatDateTime(doc.receivedAt)}</li>}
              {doc.receivedAt && doc.purchaseOrder && ["APPROVED", "SENT"].includes(doc.purchaseOrder.status) && <li>Заявка остаётся открытой до полной поставки.</li>}
              {doc.decidedAt && <li>Решение: {formatDateTime(doc.decidedAt)}</li>}
              <li>Себестоимость считается {data.vatInCost ? "с НДС" : "без НДС"}.</li>
            </ul>
          </Section>
        </div>
      </div>

      <MapDialog line={mapLine} data={data} onClose={() => setMapLine(null)} onDone={() => { setMapLine(null); router.refresh(); }} />
      <ReceiptDialog open={dialog === "receipt"} onOpenChange={(o) => !o && setDialog(null)} data={data} onDone={() => { setDialog(null); router.refresh(); }} />
      <SignDialog open={dialog === "sign"} onOpenChange={(o) => !o && setDialog(null)} data={data} onDone={() => { setDialog(null); router.refresh(); }} />
      <ReasonDialog kind="reject" open={dialog === "reject"} onOpenChange={(o) => !o && setDialog(null)} docId={doc.id} onDone={() => { setDialog(null); router.refresh(); }} />
      <ReasonDialog kind="clarify" open={dialog === "clarify"} onOpenChange={(o) => !o && setDialog(null)} docId={doc.id} onDone={() => { setDialog(null); router.refresh(); }} />
    </>
  );
}

function MapDialog({ line, data, onClose, onDone }: { line: Line | null; data: Data; onClose: () => void; onDone: () => void }) {
  const [sel, setSel] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const submit = async (body: object) => {
    setBusy(true);
    try { await api("POST", `/edo/documents/${data.doc.id}/lines/${line!.id}/map`, body); toast.success("Позиция сопоставлена, выбор запомнен для этого поставщика"); setSel(""); onDone(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Ошибка"); } finally { setBusy(false); }
  };
  const sugg = line ? data.suggestions[line.id] ?? [] : [];
  return (
    <Dialog open={!!line} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Сопоставить с позицией склада</DialogTitle><DialogDescription>{line?.name} · {line ? formatQty(line.qtyMilli, line.unit) : ""}</DialogDescription></DialogHeader>
        {sugg.length > 0 && <div className="flex flex-wrap gap-2">{sugg.map((s) => <Button key={s.id} size="sm" variant="outline" disabled={busy} onClick={() => submit({ stockItemId: s.id })}>{s.name}</Button>)}</div>}
        <div className="space-y-1.5"><Label>Все позиции склада</Label>
          <Select value={sel} onValueChange={setSel}><SelectTrigger className="w-full"><SelectValue placeholder="Выберите позицию" /></SelectTrigger>
            <SelectContent>{data.items.map((i) => <SelectItem key={i.id} value={i.id}>{i.name} ({i.unit})</SelectItem>)}</SelectContent></Select></div>
        <DialogFooter className="gap-2 sm:justify-between">
          {data.can.createItem ? <Button variant="ghost" disabled={busy} onClick={() => submit({ create: true })}><Plus /> Создать новую позицию</Button> : <span />}
          <Button disabled={!sel || busy} onClick={() => submit({ stockItemId: sel })}>Сопоставить</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReceiptDialog({ open, onOpenChange, data, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; data: Data; onDone: () => void }) {
  const { doc } = data;
  const [wh, setWh] = useState<string>("");
  const [accept, setAccept] = useState(false);
  const [busy, setBusy] = useState(false);
  const needWh = !doc.purchaseOrder;
  const soft = data.discrepancies.filter((d) => !d.blocking && d.kind !== "warning");
  const ok = (!needWh || wh) && (soft.length === 0 || accept);
  const submit = async () => {
    setBusy(true);
    try { await api("POST", `/edo/documents/${doc.id}/receipt`, { ...(needWh ? { warehouseId: wh } : {}), acceptDiscrepancy: accept }); toast.success("Приёмка проведена, остатки обновлены"); onDone(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Ошибка"); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader><DialogTitle>Принять на склад по УПД</DialogTitle><DialogDescription>На склад поступит то, что указано в УПД. Цена из УПД станет себестоимостью {data.vatInCost ? "(с НДС)" : "(без НДС)"}.</DialogDescription></DialogHeader>
        {needWh && <div className="space-y-1.5"><Label>Склад</Label>
          <Select value={wh} onValueChange={setWh}><SelectTrigger className="w-full" aria-label="Склад"><SelectValue placeholder="Куда принять" /></SelectTrigger>
            <SelectContent>{data.warehouses.map((w) => <SelectItem key={w.id} value={w.id}>{w.name}</SelectItem>)}</SelectContent></Select></div>}
        {soft.length > 0 && (
          <div className="space-y-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
            <ul className="space-y-1">{soft.map((d, i) => <li key={i}>• {d.message}</li>)}</ul>
            <label className="flex items-start gap-2"><Checkbox checked={accept} onCheckedChange={(v) => setAccept(v === true)} className="mt-0.5" /><span>Принять по фактическому УПД, расхождения вижу</span></label>
          </div>
        )}
        <DialogFooter><Button variant="ghost" onClick={() => onOpenChange(false)}>Отмена</Button><Button disabled={!ok || busy} onClick={submit}>Провести приёмку</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SignDialog({ open, onOpenChange, data, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; data: Data; onDone: () => void }) {
  const { doc } = data;
  const [confirmEmu, setConfirmEmu] = useState(false);
  const [without, setWithout] = useState(false);
  const [busy, setBusy] = useState(false);
  const needReceipt = !doc.receivedAt;
  const ok = (!data.emulated || confirmEmu) && (!needReceipt || without);
  const submit = async () => {
    setBusy(true);
    try { await api("POST", `/edo/documents/${doc.id}/sign`, { confirmEmulation: confirmEmu, withoutReceipt: without }); toast.success(data.manualDecision ? "Отмечено: принят" : data.emulated ? "Подписано в эмуляторе" : "Подписано"); onDone(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Ошибка"); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader><DialogTitle>{data.manualDecision ? "Отметить принятым" : "Подписать УПД"}</DialogTitle>
          <DialogDescription>{data.manualDecision ? "Файл загружен вручную: система только запомнит решение. Подписать нужно у оператора." : data.emulated ? "Это эмулятор: подпись имитируется, КЭП не используется, юридической силы нет." : "Документ будет подписан через оператора."}</DialogDescription></DialogHeader>
        {needReceipt && <label className="flex items-start gap-2 text-sm"><Checkbox checked={without} onCheckedChange={(v) => setWithout(v === true)} className="mt-0.5" /><span>Товар ещё не принят на склад — всё равно {data.manualDecision ? "отметить" : "подписать"}</span></label>}
        {data.emulated && <label className="flex items-start gap-2 text-sm"><Checkbox checked={confirmEmu} onCheckedChange={(v) => setConfirmEmu(v === true)} className="mt-0.5" /><span>Понимаю, что это имитация подписи</span></label>}
        <DialogFooter><Button variant="ghost" onClick={() => onOpenChange(false)}>Отмена</Button><Button disabled={!ok || busy} onClick={submit}><CheckCircle2 /> {data.manualDecision ? "Отметить" : "Подписать"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReasonDialog({ kind, open, onOpenChange, docId, onDone }: { kind: "reject" | "clarify"; open: boolean; onOpenChange: (o: boolean) => void; docId: string; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try { await api("POST", `/edo/documents/${docId}/${kind}`, { reason }); toast.success(kind === "reject" ? "Документ отклонён" : "Запрос уточнения отмечен"); setReason(""); onDone(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Ошибка"); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader><DialogTitle>{kind === "reject" ? "Отклонить УПД" : "Запросить уточнение"}</DialogTitle><DialogDescription>Причина будет передана поставщику через оператора (в эмуляторе — только записана).</DialogDescription></DialogHeader>
        <div className="space-y-1.5"><Label htmlFor="reason">Причина</Label><Textarea id="reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Например: цена выше договорной" rows={3} /></div>
        <DialogFooter><Button variant="ghost" onClick={() => onOpenChange(false)}>Отмена</Button><Button variant={kind === "reject" ? "destructive" : "default"} disabled={reason.trim().length < 5 || busy} onClick={submit}>{kind === "reject" ? "Отклонить" : "Отправить"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
