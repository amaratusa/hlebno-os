"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Banknote, Bike, Camera, MapPin, MessageCircle, Navigation, Phone, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState, PageHeader, Pill, Section } from "@/components/kit/page";
import { ApiError, api } from "@/lib/api-client";
import { humanizeApiError } from "@/lib/validation-messages";
import { formatRub } from "@/lib/money";
import { formatDateTime } from "@/lib/dates";
import { DELIVERY_STATUS_LABELS, ORDER_PAYMENT_LABELS } from "@/lib/labels";
import { yandexMapsRouteUrl, yandexNavigatorUrl } from "@/lib/delivery/nav-link";
import { DemoMap, MapCaption, demoRoute, type MapPoint } from "@/components/delivery/demo-map";

type Pay = { shiftEnabled: boolean; shiftKop: number; perOrderEnabled: boolean; perOrderKop: number; perKmEnabled: boolean; perKmKop: number; tipsEnabled: boolean; bonusesEnabled: boolean };
type OrderInfo = {
  id: string; number: number; address: string | null; addressLat: number | null; addressLng: number | null;
  dueAt: string | null; totalKop: number; paymentStatus: keyof typeof ORDER_PAYMENT_LABELS; comment: string | null; trackingToken?: string | null;
  customer: { name: string; phone: string | null } | null;
  zone?: { name: string } | null;
  outlet?: { id: string; name: string; lat: number | null; lng: number | null; address?: string | null } | null;
  lines?: { name: string; qtyMilli: number; amountKop: number }[];
};
type DeliveryRow = {
  id: string; status: keyof typeof DELIVERY_STATUS_LABELS; cashToCollectKop?: number; cashCollectedKop?: number | null; tipKop?: number; distanceMeters?: number | null;
  lastLat?: number | null; lastLng?: number | null;
  /** Что курьер может нажать сейчас (GET /courier/cabinet): строго по порядку, «Проблема» — с любого активного шага. */
  allowedStatuses?: DeliveryRow["status"][];
  order: OrderInfo;
};

type Cabinet = { shift: { id: string; outletId: string; startedAt: string; outlet: { id: string; name: string; lat: number | null; lng: number | null; address: string | null } } | null; pay: Pay; available: DeliveryRow[]; active: DeliveryRow[] };

type Act = (fn: () => Promise<unknown>, ok?: string) => Promise<void>;

const CLOSED_DELIVERY_STATUSES = new Set<DeliveryRow["status"]>(["DELIVERED", "CANCELLED", "FAILED"]);

/** Активная доставка, на которой курьер сейчас «в пути», иначе первая незавершённая — для отправки геопозиции. */
function trackedDelivery(active: DeliveryRow[]): DeliveryRow | null {
  const open = active.filter((d) => !CLOSED_DELIVERY_STATUSES.has(d.status));
  return open.find((d) => d.status === "IN_TRANSIT") ?? open.find((d) => d.status === "PICKED_UP") ?? open[0] ?? null;
}

export function CourierCabinet({ outlets, initial }: { outlets: { value: string; label: string }[]; initial: Cabinet }) {
  const router = useRouter();
  const [data, setData] = useState<Cabinet>(initial);
  const [busy, setBusy] = useState(false);
  const [outletId, setOutletId] = useState(outlets[0]?.value ?? "");

  const load = useCallback(async () => {
    const c = await api<Cabinet>("GET", "/courier/cabinet");
    setData(c);
    return c;
  }, []);

  type GeoStatus = "idle" | "waiting" | "active" | "denied" | "unsupported";
  const [geoStatus, setGeoStatus] = useState<GeoStatus>("idle");

  // Геолокация передаётся с телефона курьера только пока есть активная доставка и открыт кабинет.
  const activeId = trackedDelivery(data.active)?.id;
  useEffect(() => {
    if (!activeId) {
      setGeoStatus("idle");
      return;
    }
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGeoStatus("unsupported");
      return;
    }
    let alive = true;
    setGeoStatus("waiting");
    const send = (lat: number, lng: number) => {
      void api("POST", "/courier/location", { lat, lng, deliveryId: activeId })
        .then(() => { if (alive) setGeoStatus("active"); })
        .catch(() => undefined);
    };
    const watch = navigator.geolocation.watchPosition(
      (p) => { if (alive) send(p.coords.latitude, p.coords.longitude); },
      (err) => {
        if (!alive) return;
        if (err && err.code === 1) setGeoStatus("denied");
      },
      { enableHighAccuracy: true, maximumAge: 10_000 },
    );
    return () => {
      alive = false;
      navigator.geolocation.clearWatch(watch);
    };
  }, [activeId]);

  const act: Act = async (fn, ok) => {
    setBusy(true);
    try { await fn(); if (ok) toast.success(ok); await load(); router.refresh(); }
    catch (e) {
      toast.error(humanizeApiError(e, "Ошибка"));
      // Доставку уже изменили (другой тап, руководитель): показываем актуальный список, а не старую карточку.
      if (e instanceof ApiError && (e.code === "delivery_status_changed" || e.code === "delivery_invalid_transition")) { await load().catch(() => undefined); router.refresh(); }
    }
    finally { setBusy(false); }
  };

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

      {activeId && geoStatus !== "idle" && (
        <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border bg-card px-3 py-2 text-xs">
          <span
            aria-hidden="true"
            className={
              geoStatus === "active"
                ? "size-2 shrink-0 rounded-full bg-olive"
                : geoStatus === "denied"
                  ? "size-2 shrink-0 rounded-full bg-destructive"
                  : "size-2 shrink-0 rounded-full bg-amber-500"
            }
          />
          <span className="font-medium">
            {geoStatus === "active"
              ? "Геолокация телефона передаётся клиенту"
              : geoStatus === "denied"
                ? "Разрешите геолокацию, чтобы клиент видел вас на карте"
                : geoStatus === "unsupported"
                  ? "Геолокация недоступна в этом браузере"
                  : "Ожидаем доступ к геолокации…"}
          </span>
          <span className="text-muted-foreground">· После завершения заказа точка курьера скрывается</span>
        </div>
      )}

      {data.active.length > 0 ? (
        <>
          {data.active.length > 1 && <p className="mb-2 text-sm font-medium text-muted-foreground">Мои доставки: {data.active.length}</p>}
          {data.active.map((d) => <ActiveDelivery key={d.id} d={d} busy={busy} act={act} tipsEnabled={data.pay.tipsEnabled} />)}
        </>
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
                  <div className="mt-1 text-sm">{r.order.zone?.name ?? "Адрес откроется после назначения"}</div>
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

/**
 * Карточка одной активной доставки. Смена статуса передаёт expectedStatus — статус, который курьер видит на карточке:
 * если доставку уже перевели, сервер отвечает 409 delivery_status_changed и ничего не меняет (QA11-BUG-7).
 */
function ActiveDelivery({ d, busy, act, tipsEnabled }: { d: DeliveryRow; busy: boolean; act: Act; tipsEnabled: boolean }) {
  const [cash, setCash] = useState("");
  const [problem, setProblem] = useState("");
  const [route, setRoute] = useState<{ key: string; points: { lat: number; lng: number }[] } | null>(null);

  const dest = useMemo(
    () => (d.order.addressLat != null && d.order.addressLng != null ? { lat: d.order.addressLat, lng: d.order.addressLng } : null),
    [d.order.addressLat, d.order.addressLng],
  );
  const outlet = d.order.outlet;
  const origin = useMemo(
    () => (outlet && outlet.lat != null && outlet.lng != null ? { lat: outlet.lat, lng: outlet.lng } : null),
    [outlet],
  );
  const routeKey = dest && origin ? `${origin.lat},${origin.lng}-${dest.lat},${dest.lng}` : "";

  useEffect(() => {
    if (!dest || !origin) return;
    const key = `${origin.lat},${origin.lng}-${dest.lat},${dest.lng}`;
    let ok = true;
    void demoRoute(origin, dest).then((r) => { if (ok) setRoute({ key, points: r }); });
    return () => { ok = false; };
  }, [dest, origin]);

  const points: MapPoint[] = useMemo(() => {
    const p: MapPoint[] = [];
    if (origin) p.push({ ...origin, label: outlet?.name ?? "Точка", kind: "outlet" });
    if (dest) p.push({ ...dest, label: d.order.address ?? "Адрес", kind: "guest" });
    if (d.lastLat != null && d.lastLng != null) p.push({ lat: d.lastLat, lng: d.lastLng, label: "Курьер", kind: "courier" });
    return p;
  }, [origin, dest, outlet, d.order.address, d.lastLat, d.lastLng]);

  // Кнопки — строго по allowedStatuses с сервера. Без поля (старый ответ) — прежняя логика.
  const allowed = d.allowedStatuses;
  const can = (st: DeliveryRow["status"]) => (allowed ? allowed.includes(st) : st === "PICKED_UP" ? d.status === "ASSIGNED" : st === "IN_TRANSIT" ? d.status !== "IN_TRANSIT" && d.status !== "DELIVERED" : st === "FAILED" ? false : true);
  const setStatus = (status: DeliveryRow["status"], ok: string, extra?: Record<string, unknown>) =>
    act(() => api("PATCH", `/deliveries/${d.id}`, { status, expectedStatus: d.status, ...extra }), ok);

  return (
    <Section padded title={`Заказ №${d.order.number}`} actions={<Pill tone="info">{DELIVERY_STATUS_LABELS[d.status]}</Pill>} className="mb-3">
      <div className="space-y-1.5 text-sm">
        <div className="flex gap-2"><MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" />{d.order.address ?? "—"}</div>
        {d.order.customer && (
          <div className="flex flex-wrap items-center gap-2">
            <Phone className="size-4 text-muted-foreground" />
            <span>{d.order.customer.name}</span>
            {d.order.customer.phone && <a className="text-olive" href={`tel:${d.order.customer.phone}`}>{d.order.customer.phone}</a>}
          </div>
        )}
        <div className="text-muted-foreground">{d.order.dueAt ? `К ${formatDateTime(d.order.dueAt)} · ` : ""}{formatRub(d.order.totalKop)} · {ORDER_PAYMENT_LABELS[d.order.paymentStatus]}</div>
        {d.order.comment && <div className="text-muted-foreground">{d.order.comment}</div>}
        {!!d.order.lines?.length && <div className="text-muted-foreground">{d.order.lines.map((l) => l.name).join(", ")}</div>}
      </div>
      {points.length > 0 && <DemoMap className="relative mt-3 h-56 overflow-hidden rounded-xl border" points={points} route={route?.key === routeKey ? route.points : null} />}
      <MapCaption />
      {dest && (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button size="sm" asChild><a href={yandexNavigatorUrl(dest)}><Navigation className="size-4" /> Яндекс Навигатор</a></Button>
          <Button size="sm" variant="outline" asChild><a href={yandexMapsRouteUrl(dest)} target="_blank" rel="noreferrer">Маршрут на сайте Яндекс Карт</a></Button>
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {can("PICKED_UP") && <Button size="sm" disabled={busy} onClick={() => setStatus("PICKED_UP", "Заказ забран")}>{d.status === "PROBLEM" ? "Продолжить: забрал" : "Забрал"}</Button>}
        {can("IN_TRANSIT") && <Button size="sm" disabled={busy} onClick={() => setStatus("IN_TRANSIT", "В пути")}>{d.status === "PROBLEM" ? "Продолжить: в пути" : "В пути"}</Button>}
        {can("DELIVERED") && <Button size="sm" disabled={busy} onClick={() => setStatus("DELIVERED", "Доставлено")}>Доставил</Button>}
        {can("FAILED") && <Button size="sm" variant="outline" disabled={busy} onClick={() => setStatus("FAILED", "Отмечено: не доставлено")}>Не доставлено</Button>}
      </div>
      {Number(d.cashToCollectKop ?? 0) > 0 && (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="text-sm">Наложенный платёж (к получению {formatRub(d.cashToCollectKop ?? 0)})
            <Input className="mt-1 w-40" inputMode="decimal" value={cash} onChange={(e) => setCash(e.target.value)} placeholder="Сумма, ₽" />
          </label>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => api("POST", `/deliveries/${d.id}/cash`, { collectedKop: Math.round(Number(cash.replace(",", ".")) * 100) }), "Наличные приняты")}><Banknote className="size-4" /> Принял наличные</Button>
          {d.cashCollectedKop != null && <span className="text-xs text-olive">Принято {formatRub(d.cashCollectedKop)}</span>}
        </div>
      )}
      {tipsEnabled && <p className="text-sm text-muted-foreground">После доставки руководитель подтверждает уже полученные чаевые.</p>}
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="text-sm">Фотоотчёт
          <Input className="mt-1 w-56" type="file" accept="image/*" onChange={(e) => {
            const f = e.target.files?.[0]; if (!f) return;
            const body = new FormData(); body.append("file", f);
            void act(async () => { await api("POST", `/deliveries/${d.id}/photos`, body); }, "Фото добавлено");
          }} />
        </label>
        <Camera className="mb-2 size-4 text-muted-foreground" />
      </div>
      {can("PROBLEM") && (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <Input className="w-56" placeholder="Что случилось" value={problem} onChange={(e) => setProblem(e.target.value)} />
          <Button size="sm" variant="ghost" disabled={busy || !problem.trim()} onClick={() => setStatus("PROBLEM", "Отмечена проблема", { problemReason: problem.trim() })}>Проблема</Button>
        </div>
      )}
    </Section>
  );
}
