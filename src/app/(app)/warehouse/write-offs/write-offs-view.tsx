"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ClipboardMinus, Plus, Store } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader, Pill, Section } from "@/components/kit/page";
import { DataTable } from "@/components/kit/data-table";
import { ClientValidationError, EntityFormDialog } from "@/components/kit/entity-form";
import { LinesEditor, newLine, parseQty, type EditLine, type LineFieldErrors, type LineOption } from "@/components/kit/lines-editor";
import { writeOffLineIssues } from "@/lib/writeoff-lines";
import { api } from "@/lib/api-client";
import { formatDate, todayMsk } from "@/lib/dates";
import { formatRub, parseRubles } from "@/lib/money";
import { WRITE_OFF_REASON_LABELS, WRITE_OFF_STATUS_LABELS, options } from "@/lib/labels";

type Opt = { value: string; label: string };
interface Row {
  id: string; number: number; date: string; reason: keyof typeof WRITE_OFF_REASON_LABELS;
  status: keyof typeof WRITE_OFF_STATUS_LABELS; comment: string | null; totalCostKop: number;
  warehouse: { name: string }; createdBy?: { name: string } | null; _count: { lines: number };
}

const STATUS_TONE = { DRAFT: "warning", POSTED: "olive", CANCELLED: "neutral" } as const;

export function WriteOffsView({ rows, warehouses, items, canCreate }: { rows: Row[]; warehouses: Opt[]; items: LineOption[]; canCreate: boolean; canApprove?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState<EditLine[]>([newLine()]);
  const [lineErrors, setLineErrors] = useState<Record<string, LineFieldErrors>>({});
  const [linesError, setLinesError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function fromShowcase() {
    if (!warehouses[0]) return toast.error("Сначала заведите склад");
    const warehouseId = warehouses[0].value;
    setBusy(true);
    try {
      const act = await api<{ id: string }>("POST", "/write-off-acts/from-showcase", { warehouseId, reason: "EXPIRED" });
      toast.success("Черновик акта по остатку витрины создан");
      router.push(`/warehouse/write-offs/${act.id}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Не удалось создать акт");
    } finally { setBusy(false); }
  }

  const add = canCreate && warehouses.length > 0 && (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="outline" disabled={busy} onClick={() => void fromShowcase()}><Store /> Остаток витрины</Button>
      <Button size="sm" onClick={() => { setLines([newLine()]); setLineErrors({}); setLinesError(null); setOpen(true); }}><Plus /> Новый акт</Button>
    </div>
  );

  return (
    <>
      <PageHeader
        title="Акты списания"
        description="Порча, брак, истекший срок, питание персонала и дегустация — несколькими позициями в одном документе. Проведённый акт списывает остаток и попадает в расходы «Списания»."
        actions={add}
      />
      <Section>
        <DataTable
          rows={rows}
          onRowClick={(r) => router.push(`/warehouse/write-offs/${r.id}`)}
          empty={<EmptyState icon={<ClipboardMinus />} title="Актов списания ещё не было" description="Можно списать несколько позиций сразу или остаток витрины в конце дня." action={add} />}
          columns={[
            { key: "number", header: "№", sort: (r) => r.number, cell: (r) => <span className="num">№{r.number}</span> },
            { key: "date", header: "Дата", sort: (r) => r.date, cell: (r) => <span className="num">{formatDate(r.date)}</span> },
            { key: "wh", header: "Склад", cell: (r) => r.warehouse.name },
            { key: "reason", header: "Причина", cell: (r) => WRITE_OFF_REASON_LABELS[r.reason] },
            { key: "lines", header: "Позиций", align: "right", hideSm: true, cell: (r) => <span className="num">{r._count.lines}</span> },
            { key: "sum", header: "Сумма", align: "right", cell: (r) => <span className="num">{formatRub(r.totalCostKop)}</span> },
            { key: "status", header: "Статус", cell: (r) => <Pill tone={STATUS_TONE[r.status]}>{WRITE_OFF_STATUS_LABELS[r.status]}</Pill> },
          ]}
        />
      </Section>
      <EntityFormDialog
        open={open}
        onOpenChange={setOpen}
        title="Новый акт списания"
        description="Укажите склад, причину и позиции. Провести акт можно после проверки остатков."
        fields={[
          { name: "warehouseId", label: "Склад", type: "select", required: true, options: warehouses },
          { name: "date", label: "Дата", type: "date", required: true },
          { name: "reason", label: "Причина", type: "select", required: true, options: options(WRITE_OFF_REASON_LABELS) },
          { name: "comment", label: "Комментарий", type: "text", wide: true },
        ]}
        initial={{ warehouseId: warehouses[0]?.value, date: todayMsk(), reason: "SPOILAGE" }}
        onSubmit={async (p) => {
          const check = writeOffLineIssues(lines);
          setLineErrors(check.errors);
          setLinesError(check.formError);
          if (!check.ok) {
            const id = check.focusId;
            queueMicrotask(() => { if (id) document.getElementById(id)?.focus(); });
            throw new ClientValidationError();
          }
          const parsed = [];
          for (const l of lines) {
            const qty = parseQty(l.qty);
            const price = parseRubles(l.price || "0");
            if (!l.ref || !qty || price === null) throw new ClientValidationError();
            parsed.push({ itemId: l.ref, qtyMilli: qty, unitCostKop: price, comment: null });
          }
          const act = await api<{ id: string; warnings?: { name: string; needLabel: string; haveLabel: string }[] }>("POST", "/write-off-acts", { ...p, lines: parsed });
          if (act.warnings?.length) toast.warning(`Черновик сохранён, но остатка не хватает: ${act.warnings.map((w) => w.name).join(", ")}`);
          else toast.success("Черновик акта создан");
          router.push(`/warehouse/write-offs/${act.id}`);
        }}
      >
        <LinesEditor
          lines={lines}
          onChange={(next) => { setLines(next); setLineErrors({}); setLinesError(null); }}
          options={items}
          priceLabel="Себест. за ед."
          errors={lineErrors}
          formError={linesError}
          addButtonId="writeoff-add-line"
        />
      </EntityFormDialog>
    </>
  );
}

