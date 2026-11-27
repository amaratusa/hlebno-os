"use client";

import { formatDate } from "@/lib/dates";
import { formatRub } from "@/lib/money";
import { WRITE_OFF_REASON_LABELS, WRITE_OFF_STATUS_LABELS, formatQty } from "@/lib/labels";

interface Line { item: { name: string; sku?: string | null; unit: string }; qtyMilli: number; unitCostKop: number; amountKop: number; comment?: string | null }
interface Act {
  number: number; date: string; reason: keyof typeof WRITE_OFF_REASON_LABELS; status: keyof typeof WRITE_OFF_STATUS_LABELS;
  comment?: string | null; cancelReason?: string | null; totalCostKop: number;
  warehouse: { name: string }; outlet?: { name: string } | null;
  createdBy?: { name: string } | null; postedBy?: { name: string } | null; cancelledBy?: { name: string } | null;
  lines: Line[];
}
interface Entity { name: string; inn?: string | null; legalAddress?: string | null; legalForm?: string | null }

export function WriteOffPrintView({ act, entity }: { act: Act; entity: Entity | null }) {
  return (
    <div className="mx-auto max-w-4xl bg-white p-6 text-black print:max-w-none print:p-0">
      <style>{`@media print { .no-print { display: none !important; } body { background: white; } nav, header, aside { display: none !important; } }`}</style>
      <div className="no-print mb-4 flex gap-2">
        <button type="button" className="rounded border px-3 py-1.5 text-sm" onClick={() => window.print()}>Печать</button>
        <a className="rounded border px-3 py-1.5 text-sm" href="javascript:history.back()">Назад</a>
      </div>
      <p className="text-center text-xs uppercase tracking-wide">Унифицированная форма (по образцу ТОРГ-16)</p>
      <h1 className="mt-2 text-center text-xl font-semibold">Акт списания товарно-материальных ценностей № {act.number}</h1>
      <p className="mt-1 text-center text-sm">от {formatDate(act.date)} · статус: {WRITE_OFF_STATUS_LABELS[act.status]}</p>
      <div className="mt-6 grid gap-1 text-sm">
        <p><span className="text-neutral-600">Организация:</span> {entity?.name ?? "—"}{entity?.inn ? ` · ИНН ${entity.inn}` : ""}</p>
        {entity?.legalAddress && <p><span className="text-neutral-600">Адрес:</span> {entity.legalAddress}</p>}
        <p><span className="text-neutral-600">Склад:</span> {act.warehouse.name}{act.outlet ? ` · точка ${act.outlet.name}` : ""}</p>
        <p><span className="text-neutral-600">Причина списания:</span> {WRITE_OFF_REASON_LABELS[act.reason]}</p>
        {act.comment && <p><span className="text-neutral-600">Комментарий:</span> {act.comment}</p>}
      </div>
      <table className="mt-6 w-full border-collapse text-sm">
        <thead>
          <tr className="border-y">
            <th className="px-2 py-1.5 text-left font-medium">№</th>
            <th className="px-2 py-1.5 text-left font-medium">Наименование</th>
            <th className="px-2 py-1.5 text-left font-medium">Артикул</th>
            <th className="px-2 py-1.5 text-left font-medium">Ед.</th>
            <th className="px-2 py-1.5 text-right font-medium">Кол-во</th>
            <th className="px-2 py-1.5 text-right font-medium">Цена, ₽</th>
            <th className="px-2 py-1.5 text-right font-medium">Сумма, ₽</th>
          </tr>
        </thead>
        <tbody>
          {act.lines.map((l, i) => (
            <tr key={i} className="border-b">
              <td className="px-2 py-1.5">{i + 1}</td>
              <td className="px-2 py-1.5">{l.item.name}{l.comment ? <span className="block text-xs text-neutral-500">{l.comment}</span> : null}</td>
              <td className="px-2 py-1.5">{l.item.sku ?? "—"}</td>
              <td className="px-2 py-1.5">{l.item.unit}</td>
              <td className="px-2 py-1.5 text-right">{formatQty(l.qtyMilli)}</td>
              <td className="px-2 py-1.5 text-right">{formatRub(l.unitCostKop)}</td>
              <td className="px-2 py-1.5 text-right">{formatRub(l.amountKop)}</td>
            </tr>
          ))}
          <tr className="font-medium">
            <td className="px-2 py-2" colSpan={4}>Итого</td>
            <td className="px-2 py-2 text-right">{formatQty(act.lines.reduce((s, l) => s + l.qtyMilli, 0))}</td>
            <td />
            <td className="px-2 py-2 text-right">{formatRub(act.totalCostKop)}</td>
          </tr>
        </tbody>
      </table>
      <div className="mt-10 grid gap-8 text-sm sm:grid-cols-2">
        <div>
          <p className="text-neutral-600">Составил</p>
          <p className="mt-6 border-t pt-1">{act.createdBy?.name ?? "________________"}</p>
        </div>
        <div>
          <p className="text-neutral-600">Утвердил</p>
          <p className="mt-6 border-t pt-1">{act.postedBy?.name ?? "________________"}</p>
        </div>
      </div>
      {act.cancelledBy && <p className="mt-6 text-sm">Отменён: {act.cancelledBy.name}{act.cancelReason ? ` — ${act.cancelReason}` : ""}</p>}
    </div>
  );
}
