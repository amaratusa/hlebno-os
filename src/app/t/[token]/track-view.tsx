"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatRub } from "@/lib/money";
import { api } from "@/lib/api-client";
import { DemoMap, MapCaption, type MapPoint } from "@/components/delivery/demo-map";

type Data = {
  number: number; status: string; statusLabel: string; paymentStatus: string; isDelivery: boolean;
  carrier: string | null; aggregator: boolean; aggregatorName: string | null;
  address: string | null; addressLat: number | null; addressLng: number | null;
  outlet: { name: string; address: string | null; lat: number | null; lng: number | null } | null;
  dueAt: string | Date | null; totalKop: number; lines: { name: string; qtyMilli: number; amountKop: number }[];
  courier: { lat: number | null; lng: number | null; lastLat: number | null; lastLng: number | null; stale: boolean; note: string } | null;
  deliveredAt: string | Date | null;
};

export function TrackView({ token, data: initial }: { token: string; data: Data }) {
  const [data, setData] = useState(initial);
  const [tip, setTip] = useState("");
  const points = useMemo(() => {
    const p: MapPoint[] = [];
    if (data.outlet?.lat != null && data.outlet.lng != null) p.push({ lat: data.outlet.lat, lng: data.outlet.lng, label: data.outlet.name, kind: "outlet" });
    if (data.addressLat != null && data.addressLng != null) p.push({ lat: data.addressLat, lng: data.addressLng, label: data.address ?? "Адрес", kind: "guest" });
    const c = data.courier;
    if (c?.lat != null && c.lng != null) p.push({ lat: c.lat, lng: c.lng, label: "Курьер", kind: "courier" });
    else if (c?.stale && c.lastLat != null && c.lastLng != null) p.push({ lat: c.lastLat, lng: c.lastLng, label: "Последнее место курьера", kind: "courier" });
    return p;
  }, [data]);

  const send = async (path: string, body: object) => {
    try { setData(await api<Data>("POST", `/public/track/${token}/${path}`, body)); toast.success("Спасибо"); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Ошибка"); }
  };

  return (
    <main className="mx-auto min-h-dvh max-w-lg px-4 py-8">
      <div className="text-sm text-muted-foreground">ХЛЕБНО</div>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight">Заказ №{data.number}</h1>
      <p className="mt-2 text-lg">{data.statusLabel}</p>
      <p className="text-sm text-muted-foreground">{formatRub(data.totalKop)}{data.address ? ` · ${data.address}` : ""}</p>
      {data.aggregator && (
        <p className="mt-3 rounded-lg border bg-muted/40 p-3 text-sm">Дальше заказ везёт курьер {data.aggregatorName ?? "агрегатора"}. Следить за ним можно в их приложении. Здесь показываем только шаги кухни.</p>
      )}
      {!!data.lines.length && <ul className="mt-4 space-y-1 text-sm">{data.lines.map((l, i) => <li key={i}>{l.name} — {formatRub(l.amountKop)}</li>)}</ul>}
      {data.isDelivery && !data.aggregator && points.length > 0 && (
        <>
          <DemoMap className="relative mt-4 h-56 overflow-hidden rounded-xl border" points={points} />
          {data.courier?.note && <p className="mt-1 text-[11px] text-muted-foreground">{data.courier.note}</p>}
          <MapCaption />
        </>
      )}
      {data.carrier === "OWN" && data.status === "DONE" && (
        <div className="mt-6 space-y-3 rounded-xl border p-4">
          <div className="font-medium">Оцените доставку и оставьте чаевые</div>
          <div className="flex gap-2">
            {[1, 2, 3, 4, 5].map((n) => <Button key={n} size="sm" variant="outline" onClick={() => send("rating", { score: n })}>{n}</Button>)}
          </div>
          <div className="flex gap-2">
            <Input inputMode="decimal" placeholder="Чаевые, ₽" value={tip} onChange={(e) => setTip(e.target.value)} />
            <Button onClick={() => send("tip", { tipKop: Math.round(Number(tip.replace(",", ".")) * 100) })}>Отправить</Button>
          </div>
        </div>
      )}
    </main>
  );
}
