"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { PageHeader, Pill, Section } from "@/components/kit/page";
import { api } from "@/lib/api-client";
import { formatRub } from "@/lib/money";
import { toAggregatorStatus, AGGREGATOR_FLOW, type AggregatorStatus } from "@/lib/delivery/status";
import { SourceBadge, CarrierBadge } from "@/components/delivery/source-badge";

const LABELS: Record<AggregatorStatus, string> = {
  NEW: "Новый", ACCEPTED_BY_RESTAURANT: "Ресторан принял", COOKING: "Готовится", READY: "Готов",
  TAKEN_BY_COURIER: "Курьер забрал", DELIVERED: "Доставлен", CANCELLED: "Отменён",
};

type Order = { id: string; number: number; source: string; status: string; totalKop: number; delivery?: { status: string; carrier: string } | null; emulator?: boolean };

export function EmulatorView({ outlets }: { outlets: { value: string; label: string }[] }) {
  const [outletId, setOutletId] = useState(outlets[0]?.value ?? "");
  const [source, setSource] = useState<"YANDEX_EDA" | "KUPER">("YANDEX_EDA");
  const [carrier, setCarrier] = useState<"AGGREGATOR" | "OWN">("AGGREGATOR");
  const [rows, setRows] = useState<Order[]>([]);
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setBusy(true);
    try {
      const o = await api<Order>("POST", "/delivery/emulator/orders", { source, carrier, outletId, lines: [{ name: "Хлеб «Демо»", qtyMilli: 1000, priceKop: 12000 }] });
      toast.success(`Эмулятор: тестовый заказ №${o.number}`);
      setRows((xs) => [o, ...xs]);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Ошибка"); }
    finally { setBusy(false); }
  };

  const advance = async (o: Order, status: AggregatorStatus) => {
    setBusy(true);
    try {
      const upd = await api<Order>("POST", `/delivery/emulator/orders/${o.id}/advance`, { status });
      setRows((xs) => xs.map((x) => (x.id === o.id ? { ...x, ...upd } : x)));
      toast.success(`Эмулятор: ${LABELS[status]}`);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Ошибка"); }
    finally { setBusy(false); }
  };

  return (
    <>
      <PageHeader title="Эмулятор агрегаторов" description="Это не живое подключение к Яндекс Еде и Куперу. Здесь можно прислать тестовый заказ и пройти статусы так, как это сделает агрегатор." />
      <Section padded className="mb-3 border-warning/40 bg-warning/5">
        <p className="text-sm font-medium">Эмулятор. Живого кабинета партнёра и реальных заказов с витрин нет.</p>
        <p className="mt-1 text-xs text-muted-foreground">Для своей доставки заказ появится в ленте курьера после статуса «Готов». Если везёт курьер агрегатора, в ОС остаётся только кухня.</p>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="text-sm">Канал
            <select className="mt-1 flex h-9 rounded-md border bg-background px-2 text-sm" value={source} onChange={(e) => setSource(e.target.value as "YANDEX_EDA" | "KUPER")}>
              <option value="YANDEX_EDA">Яндекс Еда</option>
              <option value="KUPER">Купер</option>
            </select>
          </label>
          <label className="text-sm">Кто везёт
            <select className="mt-1 flex h-9 rounded-md border bg-background px-2 text-sm" value={carrier} onChange={(e) => setCarrier(e.target.value as "AGGREGATOR" | "OWN")}>
              <option value="AGGREGATOR">Курьер агрегатора</option>
              <option value="OWN">Наш курьер</option>
            </select>
          </label>
          <label className="text-sm">Точка
            <select className="mt-1 flex h-9 rounded-md border bg-background px-2 text-sm" value={outletId} onChange={(e) => setOutletId(e.target.value)}>
              {outlets.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
          <Button size="sm" disabled={busy || !outletId} onClick={create}>Прислать тестовый заказ</Button>
        </div>
      </Section>
      {rows.map((o) => {
        const cur = toAggregatorStatus(o.status, o.delivery?.status ?? null);
        const next = AGGREGATOR_FLOW[cur] ?? [];
        return (
          <Section key={o.id} padded className="mb-2" title={`Заказ №${o.number}`} actions={<><SourceBadge source={o.source} /><CarrierBadge carrier={o.delivery?.carrier} /><Pill>{LABELS[cur]}</Pill></>}>
            <div className="text-sm text-muted-foreground">{formatRub(o.totalKop)} · <Link className="text-olive hover:underline" href={`/orders/${o.id}`}>открыть в заказах</Link></div>
            <div className="mt-2 flex flex-wrap gap-2">
              {next.map((st) => <Button key={st} size="sm" variant={st === "CANCELLED" ? "ghost" : "outline"} disabled={busy} onClick={() => advance(o, st)}>{LABELS[st]}</Button>)}
            </div>
          </Section>
        );
      })}
    </>
  );
}
