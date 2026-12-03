"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Banknote, Bike, Camera, MapPin, MessageCircle, Navigation, Phone, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState, PageHeader, Pill, Section } from "@/components/kit/page";
import { api } from "@/lib/api-client";
import { formatRub } from "@/lib/money";
import { formatDateTime } from "@/lib/dates";
import { DELIVERY_STATUS_LABELS, ORDER_PAYMENT_LABELS } from "@/lib/labels";
import { yandexMapsRouteUrl, yandexNavigatorUrl } from "@/lib/delivery/nav-link";
import { DemoMap, demoRoute, type MapPoint } from "@/components/delivery/demo-map";

type Pay = { shiftEnabled: boolean; shiftKop: number; perOrderEnabled: boolean; perOrderKop: number; perKmEnabled: boolean; perKmKop: number; tipsEnabled: boolean; bonusesEnabled: boolean };
type OrderInfo = {
  id: string; number: number; address: string | null; addressLat: number | null; addressLng: number | null;
  dueAt: string | null; totalKop: number; paymentStatus: keyof typeof ORDER_PAYMENT_LABELS; comment: string | null; trackingToken?: string | null;
  customer: { name: string; phone: string | null } | null;
  outlet?: { id: string; name: string; lat: number | null; lng: number | null; address?: string | null } | null;
  lines?: { name: string; qtyMilli: number; amountKop: number }[];
};
type DeliveryRow = {
  id: string; status: keyof typeof DELIVERY_STATUS_LABELS; cashToCollectKop?: number; cashCollectedKop?: number | null; tipKop?: number; distanceMeters?: number | null;
  lastLat?: number | null; lastLng?: number | null;
  order: OrderInfo;
};

type Cabinet = { shift: { id: string; outletId: string; startedAt: string; outlet: { id: string; name: string; lat: number | null; lng: number | null; address: string | null } } | null; pay: Pay; available: DeliveryRow[]; active: DeliveryRow[] };

export function CourierCabinet({ outlets, initial }: { outlets: { value: string; label: string }[]; initial: Cabinet }) {
  const router = useRouter();
  const [data, setData] = useState<Cabinet>(initial);
  const [busy, setBusy] = useState(false);
  const [outletId, setOutletId] = useState(outlets[0]?.value ?? "");
  const [tip, setTip] = useState("");
  const [cash, setCash] = useState("");
  const [problem, setProblem] = useState("");
  const [route, setRoute] = useState<{ key: string; points: { lat: number; lng: number }[] } | null>(null);

  const load = useCallback(async () => {
    const c = await api<Cabinet>("GET", "/courier/cabinet");
    setData(c);
    return c;
  }, []);

  const active = data.active[0] ?? null;
  const dest = useMemo(
    () => (active && active.order.addressLat != null && active.order.addressLng != null
      ? { lat: active.order.addressLat, lng: active.order.addressLng } : null),
    [active],
  );
  const origin = useMemo(
    () => (active?.order.outlet && active.order.outlet.lat != null && active.order.outlet.lng != null
      ? { lat: active.order.outlet.lat, lng: active.order.outlet.lng } : null),
    [active],
  );
  const routeKey = dest && origin ? `${origin.lat},${origin.lng}-${dest.lat},${dest.lng}` : "";

  useEffect(() => {
    if (!dest || !origin) return;
    const key = `${origin.lat},${origin.lng}-${dest.lat},${dest.lng}`;
    let ok = true;
    void demoRoute(origin, dest).then((r) => { if (ok) setRoute({ key, points: r }); });
    return () => { ok = false; };
  }, [dest, origin]);

  // Геолокация только пока кабинет открыт на экране.
  const activeId = active?.id;
  useEffect(() => {
    if (!activeId || !navigator.geolocation) return;
    const send = (lat: number, lng: number) => { void api("POST", "/courier/location", { lat, lng, deliveryId: activeId }).catch(() => undefined); };
    const watch = navigator.geolocation.watchPosition((p) => send(p.coords.latitude, p.coords.longitude), () => undefined, { enableHighAccuracy: true, maximumAge: 10_000 });
    return () => { navigator.geolocation.clearWatch(watch); };
  }, [activeId]);

  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    try { await fn(); if (ok) toast.success(ok); await load(); router.refresh(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Ошибка"); }
    finally { setBusy(false); }
  };

  const points: MapPoint[] = useMemo(() => {
    const p: MapPoint[] = [];
    if (origin) p.push({ ...origin, label: active?.order.outlet?.name ?? "Точка", kind: "outlet" });
    if (dest) p.push({ ...dest, label: active?.order.address ?? "Адрес", kind: "guest" });
    if (active?.lastLat != null && active.lastLng != null) p.push({ lat: active.lastLat, lng: active.lastLng, label: "Курьер", kind: "courier" });
    return p;
  }, [origin, dest, active]);

  return (
    <>
      <PageHeader title="Кабинет курьера" description="Смена, заказы, маршрут на демо-карте и заработок — как у кассира, только для доставки." />
      <Section padded title="Смена" className="mb-3">
        {data.shift ? (
          <div className="flex flex-wrap items-center gap-2">
            <div className="text-sm">Открыта на точке <b>{data.shift.outlet.name}</b> с {formatDateTime(data.shift.startedAt)}</div>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => api("POST", "/courier/shift/close"), "Смена закрыта")}>Закрыть смену</Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-sm">Точка
              <select className="mt-1 flex h-9 w-56 rounded-md border bg-background px-2 text-sm" value={outletId} onChange={(e) => setOutletId(e.target.value)}>
                {outlets.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </label>
            <Button size="sm" disabled={busy || !outletId} onClick={() => act(() => api("POST", "/courier/shift/open", { outletId }), "Смена открыта")}>Открыть смену</Button>
          </div>
        )}
        <p className="mt-2 text-xs text-muted-foreground">
          Оплата точки: {data.pay.shiftEnabled ? `смена ${formatRub(data.pay.shiftKop)}` : "без ставки за смену"}
          {data.pay.perOrderEnabled ? ` · заказ ${formatRub(data.pay.perOrderKop)}` : ""}
          {data.pay.perKmEnabled ? ` · км ${formatRub(data.pay.perKmKop)}` : ""}
          {data.pay.tipsEnabled ? " · чаевые" : ""}
          {data.pay.bonusesEnabled ? " · бонусы" : ""}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" variant="outline" asChild><Link href="/earnings"><Wallet className="size-4" /> Мой заработок</Link></Button>
          <Button size="sm" variant="outline" asChild><Link href="/messenger"><MessageCircle className="size-4" /> Чат с точкой</Link></Button>
        </div>
      </Section>

      {active ? (
        <Section padded title={`Заказ №${active.order.number}`} actions={<Pill tone="info">{DELIVERY_STATUS_LABELS[active.status]}</Pill>} className="mb-3">
          <div className="space-y-1.5 text-sm">
            <div className="flex gap-2"><MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" />{active.order.address ?? "—"}</div>
            {active.order.customer && (
              <div className="flex flex-wrap items-center gap-2">
                <Phone className="size-4 text-muted-foreground" />
                <span>{active.order.customer.name}</span>
                {active.order.customer.phone && <a className="text-olive" href={`tel:${active.order.customer.phone}`}>{active.order.customer.phone}</a>}
              </div>
            )}
            <div className="text-muted-foreground">{active.order.dueAt ? `К ${formatDateTime(active.order.dueAt)} · ` : ""}{formatRub(active.order.totalKop)} · {ORDER_PAYMENT_LABELS[active.order.paymentStatus]}</div>
            {active.order.comment && <div className="text-muted-foreground">{active.order.comment}</div>}
            {!!active.order.lines?.length && <div className="text-muted-foreground">{active.order.lines.map((l) => l.name).join(", ")}</div>}
          </div>
          {points.length > 0 && <DemoMap className="relative mt-3 h-56 overflow-hidden rounded-xl border" points={points} route={route?.key === routeKey ? route.points : null} />}
          <p className="mt-1 text-[11px] text-muted-foreground">Демо-карта (OpenStreetMap). Точка обновляется, только пока приложение на экране.</p>
          {dest && (
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" asChild><a href={yandexNavigatorUrl(dest)}><Navigation className="size-4" /> Яндекс Навигатор</a></Button>
              <Button size="sm" variant="outline" asChild><a href={yandexMapsRouteUrl(dest)} target="_blank" rel="noreferrer">Маршрут на сайте Яндекс Карт</a></Button>
            </div>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            {active.status === "ASSIGNED" && <Button size="sm" disabled={busy} onClick={() => act(() => api("PATCH", `/deliveries/${active.id}`, { status: "PICKED_UP" }), "Заказ забран")}>Забрал</Button>}
            {active.status !== "IN_TRANSIT" && active.status !== "DELIVERED" && <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => api("PATCH", `/deliveries/${active.id}`, { status: "IN_TRANSIT" }), "В пути")}>В пути</Button>}
            <Button size="sm" disabled={busy} onClick={() => act(() => api("PATCH", `/deliveries/${active.id}`, { status: "DELIVERED" }), "Доставлено")}>Доставил</Button>
          </div>
          {Number(active.cashToCollectKop ?? 0) > 0 && (
            <div className="mt-3 flex flex-wrap items-end gap-2">
              <label className="text-sm">Наложенный платёж (к получению {formatRub(active.cashToCollectKop ?? 0)})
                <Input className="mt-1 w-40" inputMode="decimal" value={cash} onChange={(e) => setCash(e.target.value)} placeholder="Сумма, ₽" />
              </label>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => api("POST", `/deliveries/${active.id}/cash`, { collectedKop: Math.round(Number(cash.replace(",", ".")) * 100) }), "Наличные приняты")}><Banknote className="size-4" /> Принял наличные</Button>
              {active.cashCollectedKop != null && <span className="text-xs text-olive">Принято {formatRub(active.cashCollectedKop)}</span>}
            </div>
          )}
          {data.pay.tipsEnabled && (
            <div className="mt-3 flex flex-wrap items-end gap-2">
              <label className="text-sm">Чаевые, ₽
                <Input className="mt-1 w-32" inputMode="decimal" value={tip} onChange={(e) => setTip(e.target.value)} />
              </label>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => api("POST", `/deliveries/${active.id}/tip`, { tipKop: Math.round(Number(tip.replace(",", ".")) * 100) }), "Чаевые сохранены")}>Сохранить чаевые</Button>
              {!!active.tipKop && <span className="text-xs">{formatRub(active.tipKop)}</span>}
            </div>
          )}
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <label className="text-sm">Фотоотчёт
              <Input className="mt-1 w-56" type="file" accept="image/*" onChange={(e) => {
                const f = e.target.files?.[0]; if (!f) return;
                const body = new FormData(); body.append("file", f);
                void act(async () => { await api("POST", `/deliveries/${active.id}/photos`, body); }, "Фото добавлено");
              }} />
            </label>
            <Camera className="mb-2 size-4 text-muted-foreground" />
          </div>
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <Input className="w-56" placeholder="Что случилось" value={problem} onChange={(e) => setProblem(e.target.value)} />
            <Button size="sm" variant="ghost" disabled={busy || !problem.trim()} onClick={() => act(() => api("PATCH", `/deliveries/${active.id}`, { status: "PROBLEM", problemReason: problem.trim() }), "Отмечена проблема")}>Проблема</Button>
          </div>
        </Section>
      ) : (
        <Section padded className="mb-3"><EmptyState icon={<Bike />} title="Активного заказа нет" description="Возьмите готовый заказ из списка ниже." /></Section>
      )}

      <Section padded title="Доступные заказы">
        {!data.shift ? <p className="text-sm text-muted-foreground">Откройте смену, чтобы брать заказы своей точки.</p>
          : data.available.length === 0 ? <p className="text-sm text-muted-foreground">Пока нет готовых заказов.</p>
          : (
            <div className="grid gap-3 md:grid-cols-2">
              {data.available.map((r) => (
                <div key={r.id} className="rounded-xl border p-3">
                  <div className="font-medium">Заказ №{r.order.number}</div>
                  <div className="mt-1 text-sm">{r.order.address}</div>
                  <div className="text-xs text-muted-foreground">{formatRub(r.order.totalKop)} · {ORDER_PAYMENT_LABELS[r.order.paymentStatus]}{r.order.dueAt ? ` · к ${formatDateTime(r.order.dueAt)}` : ""}</div>
                  <Button className="mt-2" size="sm" disabled={busy} onClick={() => act(() => api("POST", `/deliveries/${r.id}/claim`), "Заказ ваш")}>Взять заказ</Button>
                </div>
              ))}
            </div>
          )}
      </Section>
    </>
  );
}
