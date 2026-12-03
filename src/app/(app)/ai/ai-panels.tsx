"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { AlertTriangle, ArrowUpRight, Calculator, Info, Loader2, OctagonAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Pill, Section } from "@/components/kit/page";
import { api, ApiError } from "@/lib/api-client";

interface Signal { id: string; level: "critical" | "warning" | "info"; title: string; detail: string; href: string; action: string; period: string; method: string }

const LEVEL = {
  critical: { icon: OctagonAlert, tone: "danger" as const, label: "срочно" },
  warning: { icon: AlertTriangle, tone: "warning" as const, label: "внимание" },
  info: { icon: Info, tone: "neutral" as const, label: "к сведению" },
};

export function SignalsPanel() {
  const [data, setData] = useState<{ signals: Signal[]; checked: string[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api<{ signals: Signal[]; checked: string[] }>("GET", "/ai/signals").then(setData).catch((e) => setErr(e instanceof ApiError ? e.message : "Не удалось загрузить сигналы"));
  }, []);
  return (
    <Section padded title="Что требует внимания" description="Сигналы считает система по правилам — без модели. Нажмите, чтобы открыть цифры.">
      {err ? <p className="text-sm text-muted-foreground">{err}</p> : !data ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Проверяем данные…</div>
      ) : data.signals.length === 0 ? (
        <p className="text-sm text-muted-foreground">Сейчас всё в норме. Проверено: {data.checked.join(", ") || "—"}.</p>
      ) : (
        <>
          <ul className="grid gap-2 md:grid-cols-2">
            {data.signals.map((s) => {
              const L = LEVEL[s.level];
              return (
                <li key={s.id}>
                  <Link href={s.href} className="group block h-full rounded-lg border p-3 hover:bg-muted/50">
                    <div className="flex items-start gap-2">
                      <L.icon className={s.level === "critical" ? "mt-0.5 size-4 shrink-0 text-destructive" : s.level === "warning" ? "mt-0.5 size-4 shrink-0 text-amber-600" : "mt-0.5 size-4 shrink-0 text-muted-foreground"} />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-sm font-medium">{s.title}<Pill tone={L.tone}>{L.label}</Pill></div>
                        <p className="mt-0.5 text-xs text-muted-foreground">{s.detail}</p>
                        <p className="mt-1 text-xs"><span className="font-medium">Совет:</span> {s.action}</p>
                        <p className="mt-1 text-[11px] text-muted-foreground">{s.period} · {s.method}</p>
                      </div>
                      <ArrowUpRight className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground" />
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
          <p className="mt-2 text-[11px] text-muted-foreground">Проверено: {data.checked.join(", ")}.</p>
        </>
      )}
    </Section>
  );
}

interface WhatIfResult { title: string; period: string; source: string; method: string; href: string; facts: { label: string; value: string }[] }

export function WhatIfPanel() {
  const [kind, setKind] = useState<"bake" | "price" | "avg_check">("bake");
  const [products, setProducts] = useState<string[]>([]);
  const [product, setProduct] = useState("");
  const [n, setN] = useState("10");
  const [pricePct, setPricePct] = useState("5");
  const [volumePct, setVolumePct] = useState("0");
  const [delta, setDelta] = useState("30");
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<WhatIfResult | null>(null);
  useEffect(() => {
    api<{ products: string[] }>("GET", "/ai/whatif/options").then((r) => { setProducts(r.products); setProduct(r.products[0] ?? ""); }).catch(() => setProducts([]));
  }, []);
  async function run() {
    setBusy(true);
    try {
      const body = kind === "bake" ? { kind, product, deltaQty: Math.round(Number(n)) } : kind === "price" ? { kind, product, pricePct: Number(pricePct), volumePct: Number(volumePct) } : { kind, deltaRub: Number(delta) };
      setRes(await api<WhatIfResult>("POST", "/ai/whatif", body));
    } catch (e) { toast.error(e instanceof ApiError ? e.message : "Ошибка"); } finally { setBusy(false); }
  }
  const sel = "h-9 rounded-md border bg-background px-2 text-sm";
  return (
    <Section padded title="Что если" description="Сценарий по фактическим продажам за 28 дней. Это оценка, а не прогноз модели.">
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-xs text-muted-foreground">Сценарий
          <select className={sel} value={kind} onChange={(e) => { setKind(e.target.value as typeof kind); setRes(null); }}>
            <option value="bake">Изменить выпечку</option>
            <option value="price">Изменить цену</option>
            <option value="avg_check">Поднять средний чек</option>
          </select>
        </label>
        {kind !== "avg_check" && (
          <label className="grid gap-1 text-xs text-muted-foreground">Товар
            <select className={`${sel} max-w-56`} value={product} onChange={(e) => setProduct(e.target.value)} disabled={!products.length}>
              {products.length ? products.map((p) => <option key={p} value={p}>{p}</option>) : <option>нет продаж</option>}
            </select>
          </label>
        )}
        {kind === "bake" && <label className="grid gap-1 text-xs text-muted-foreground">Штук в день (±)<Input className="w-24" type="number" value={n} onChange={(e) => setN(e.target.value)} /></label>}
        {kind === "price" && <>
          <label className="grid gap-1 text-xs text-muted-foreground">Цена, %<Input className="w-20" type="number" value={pricePct} onChange={(e) => setPricePct(e.target.value)} /></label>
          <label className="grid gap-1 text-xs text-muted-foreground">Продажи, % (допущение)<Input className="w-24" type="number" value={volumePct} onChange={(e) => setVolumePct(e.target.value)} /></label>
        </>}
        {kind === "avg_check" && <label className="grid gap-1 text-xs text-muted-foreground">На сколько ₽<Input className="w-24" type="number" value={delta} onChange={(e) => setDelta(e.target.value)} /></label>}
        <Button onClick={run} disabled={busy || (kind !== "avg_check" && !product)}>{busy ? <Loader2 className="animate-spin" /> : <Calculator />} Посчитать</Button>
      </div>
      {res && (
        <div className="mt-3 rounded-lg border p-3">
          <div className="flex flex-wrap items-center gap-2 text-sm font-medium">{res.title}<Pill tone="warning">оценка</Pill></div>
          <dl className="mt-2 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
            {res.facts.map((f, i) => <div key={i} className="flex justify-between gap-2 border-b border-dashed py-1"><dt className="text-muted-foreground">{f.label}</dt><dd className="num text-right">{f.value}</dd></div>)}
          </dl>
          <p className="mt-2 text-xs text-muted-foreground">Период: {res.period} · Источник: {res.source} · Методика: {res.method} · <Link className="text-olive hover:underline" href={res.href}>Открыть цифры</Link></p>
        </div>
      )}
    </Section>
  );
}
