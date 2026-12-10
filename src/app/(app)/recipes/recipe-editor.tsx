"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Metric, Section } from "@/components/kit/page";
import { api, ApiError } from "@/lib/api-client";
import { humanizeApiMessage, humanizeFieldError } from "@/lib/validation-messages";
import { costRecipe } from "@/lib/calc/recipe";
import { formatBp, formatRub, kopToInput, parseRubles } from "@/lib/money";
import { INGREDIENT_ROLE_LABELS, options, RECIPE_STATUS_LABELS } from "@/lib/labels";

type Opt = { value: string; label: string };
export type ItemOpt = Opt & { unit: string; costKop: number | null; name: string };
type Role = keyof typeof INGREDIENT_ROLE_LABELS;
export interface RecipeData {
  id?: string; name?: string; productId?: string | null; status?: keyof typeof RECIPE_STATUS_LABELS; yieldQty?: number; unitWeightGrams?: number | null; lossBp?: number | null;
  starterType?: string | null; doughTempC?: number | null; fermentation?: string | null; proofing?: string | null; bakeTempC?: number | null; bakeMinutes?: number | null;
  steps?: string | null; packagingCostKop?: number | null; directCostKop?: number | null; targetMarginBp?: number | null; notes?: string | null;
  ingredients?: { itemId: string; qtyMilli: number; role: Role; comment: string | null }[];
}

let k = 0;
const num = (s: string) => Number(s.replace(/\s/g, "").replace(",", "."));
const str = (v: number | null | undefined, div = 1) => (v === null || v === undefined ? "" : String(v / div).replace(".", ","));

export function RecipeEditor({ initial, products, items, onDone }: { initial: RecipeData; products: Opt[]; items: ItemOpt[]; onDone?: () => void }) {
  const router = useRouter();
  const [f, setF] = useState(() => ({
    name: initial.name ?? "", productId: initial.productId ?? "", status: initial.status ?? "DRAFT", yieldQty: str(initial.yieldQty ?? 1), unitWeightGrams: str(initial.unitWeightGrams),
    lossPct: str(initial.lossBp, 100), starterType: initial.starterType ?? "", doughTempC: str(initial.doughTempC), fermentation: initial.fermentation ?? "", proofing: initial.proofing ?? "",
    bakeTempC: str(initial.bakeTempC), bakeMinutes: str(initial.bakeMinutes), steps: initial.steps ?? "", packaging: kopToInput(initial.packagingCostKop ?? null),
    direct: kopToInput(initial.directCostKop ?? null), marginPct: str(initial.targetMarginBp, 100), notes: initial.notes ?? "",
  }));
  const [ings, setIngs] = useState(() => (initial.ingredients ?? []).map((i) => ({ key: ++k, itemId: i.itemId, qty: str(i.qtyMilli, 1000), role: i.role, comment: i.comment ?? "" })));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (p: Partial<typeof f>) => setF((s) => ({ ...s, ...p }));
  const setIng = (key: number, p: Partial<(typeof ings)[number]>) => setIngs((s) => s.map((x) => (x.key === key ? { ...x, ...p } : x)));

  const calc = useMemo(() => {
    const yieldQty = Math.max(1, Math.round(num(f.yieldQty)) || 1);
    return costRecipe({
      yieldQty,
      lossBp: f.lossPct ? Math.round(num(f.lossPct) * 100) || 0 : null,
      packagingCostKop: parseRubles(f.packaging || "0"),
      directCostKop: parseRubles(f.direct || "0"),
      targetMarginBp: f.marginPct ? Math.round(num(f.marginPct) * 100) || null : null,
      ingredients: ings.filter((i) => i.itemId).map((i) => {
        const it = items.find((x) => x.value === i.itemId);
        return { itemId: i.itemId, name: it?.name ?? "?", unit: it?.unit ?? "", qtyMilli: Math.round((num(i.qty) || 0) * 1000), role: i.role, unitCostKop: it?.costKop ?? null };
      }),
    });
  }, [f, ings, items]);

  async function save() {
    setErr(null);
    const optInt = (s: string) => (s.trim() === "" ? null : Math.round(num(s)));
    const ingredients = [];
    for (const i of ings) {
      if (!i.itemId) { setErr("В каждой строке выберите сырьё"); return; }
      const q = num(i.qty);
      if (!Number.isFinite(q) || q <= 0) { setErr("Количество сырья должно быть больше нуля"); return; }
      ingredients.push({ itemId: i.itemId, qtyMilli: Math.round(q * 1000), role: i.role, comment: i.comment || null });
    }
    const body = {
      name: f.name, productId: f.productId || null, status: f.status, yieldQty: Math.round(num(f.yieldQty)), unitWeightGrams: optInt(f.unitWeightGrams),
      lossBp: f.lossPct.trim() ? Math.round(num(f.lossPct) * 100) : null, starterType: f.starterType || null, doughTempC: optInt(f.doughTempC),
      fermentation: f.fermentation || null, proofing: f.proofing || null, bakeTempC: optInt(f.bakeTempC), bakeMinutes: optInt(f.bakeMinutes), steps: f.steps || null,
      packagingCostKop: f.packaging.trim() ? parseRubles(f.packaging) : null, directCostKop: f.direct.trim() ? parseRubles(f.direct) : null,
      targetMarginBp: f.marginPct.trim() ? Math.round(num(f.marginPct) * 100) : null, notes: f.notes || null, ingredients,
    };
    setBusy(true);
    try {
      if (initial.id) {
        await api("PATCH", `/recipes/${initial.id}`, body);
        toast.success("Техкарта сохранена");
        onDone?.();
        router.refresh();
      } else {
        const r = await api<{ id: string }>("POST", "/recipes", body);
        toast.success("Техкарта создана");
        router.push(`/recipes/${r.id}`);
      }
    } catch (e) {
      if (e instanceof ApiError) {
        const fe = e.details?.fieldErrors ?? {};
        const first = Object.entries(fe)[0];
        setErr(first ? humanizeFieldError(first[0], first[1]?.[0] ?? "") : humanizeApiMessage(e.message));
      } else setErr("Не удалось сохранить");
    } finally { setBusy(false); }
  }

  const field = (id: keyof typeof f, label: string, opts: { suffix?: string; type?: string; wide?: boolean; placeholder?: string } = {}) => (
    <div className={`grid gap-1.5 ${opts.wide ? "sm:col-span-2" : ""}`}>
      <Label htmlFor={`r-${id}`}>{label}</Label>
      <div className="relative">
        <Input id={`r-${id}`} type={opts.type ?? "text"} inputMode={opts.suffix ? "decimal" : undefined} className={opts.suffix ? "num pr-10" : ""} value={f[id]} placeholder={opts.placeholder} onChange={(e) => set({ [id]: e.target.value } as Partial<typeof f>)} />
        {opts.suffix && <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-xs text-muted-foreground">{opts.suffix}</span>}
      </div>
    </div>
  );

  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
      <div className="space-y-4">
        <Section padded title="Основное">
          <div className="grid gap-4 sm:grid-cols-2">
            {field("name", "Название", { wide: true, placeholder: "Например: Хлеб пшеничный на закваске" })}
            <div className="grid gap-1.5">
              <Label>Товар ассортимента</Label>
              <Select value={f.productId || "__none"} onValueChange={(v) => set({ productId: v === "__none" ? "" : v })}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="__none">Не связана</SelectItem>{products.map((p) => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label>Статус</Label>
              <Select value={f.status} onValueChange={(v) => set({ status: v as typeof f.status })}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>{options(RECIPE_STATUS_LABELS).map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">Действующая версия одна: при активации остальные уходят в архив.</p>
            </div>
            {field("yieldQty", "Выход партии, шт", { suffix: "шт" })}
            {field("unitWeightGrams", "Вес изделия", { suffix: "г" })}
            {field("lossPct", "Технологические потери", { suffix: "%" })}
            {field("marginPct", "Целевая маржа", { suffix: "%" })}
          </div>
        </Section>
        <Section padded title="Состав" description="Количество — в единицах учёта сырья (кг: 0,5 = 500 г). Роль «мука» и «вода» нужна для пекарских процентов и гидратации."
          actions={<Button size="sm" variant="outline" onClick={() => setIngs((s) => [...s, { key: ++k, itemId: "", qty: "", role: "OTHER", comment: "" }])}><Plus /> Сырьё</Button>}>
          {ings.length === 0 ? (
            <p className="text-sm text-muted-foreground">Добавьте сырьё. {items.length === 0 && "Сначала заведите номенклатуру сырья на складе."}</p>
          ) : (
            <div className="space-y-2">
              {ings.map((i) => {
                const it = items.find((x) => x.value === i.itemId);
                const c = calc.ingredients.find((x) => x.itemId === i.itemId);
                return (
                  <div key={i.key} className="grid grid-cols-2 gap-2 rounded-lg border p-2 sm:grid-cols-[minmax(0,1fr)_100px_130px_90px_auto] sm:items-center sm:border-0 sm:p-0">
                    <Select value={i.itemId} onValueChange={(v) => setIng(i.key, { itemId: v })}>
                      <SelectTrigger className="col-span-2 w-full sm:col-span-1" aria-label="Сырьё"><SelectValue placeholder="Сырьё" /></SelectTrigger>
                      <SelectContent>{items.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
                    </Select>
                    <div className="relative">
                      <Input className="num pr-8" inputMode="decimal" aria-label="Количество" value={i.qty} onChange={(e) => setIng(i.key, { qty: e.target.value })} />
                      <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-[11px] text-muted-foreground">{it?.unit}</span>
                    </div>
                    <Select value={i.role} onValueChange={(v) => setIng(i.key, { role: v as Role })}>
                      <SelectTrigger className="w-full" aria-label="Роль"><SelectValue /></SelectTrigger>
                      <SelectContent>{options(INGREDIENT_ROLE_LABELS).map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
                    </Select>
                    <div className="num text-right text-xs text-muted-foreground">
                      {c?.costKop != null ? formatRub(c.costKop) : <span className="text-warning">нет цены</span>}
                      {c?.bakersBp != null && <div>{formatBp(c.bakersBp)}</div>}
                    </div>
                    <Button variant="ghost" size="icon" aria-label="Удалить" onClick={() => setIngs((s) => s.filter((x) => x.key !== i.key))}><Trash2 /></Button>
                  </div>
                );
              })}
            </div>
          )}
        </Section>
        <Section padded title="Технология">
          <div className="grid gap-4 sm:grid-cols-2">
            {field("starterType", "Закваска / опара")}
            {field("doughTempC", "Температура теста", { suffix: "°C" })}
            {field("fermentation", "Брожение", { placeholder: "Время, температура, обминки" })}
            {field("proofing", "Расстойка")}
            {field("bakeTempC", "Температура выпечки", { suffix: "°C" })}
            {field("bakeMinutes", "Время выпечки", { suffix: "мин" })}
            <div className="grid gap-1.5 sm:col-span-2"><Label htmlFor="r-steps">Этапы производства</Label><Textarea id="r-steps" rows={6} value={f.steps} onChange={(e) => set({ steps: e.target.value })} placeholder={"1. Замес…\n2. Брожение…"} /></div>
            <div className="grid gap-1.5 sm:col-span-2"><Label htmlFor="r-notes">Примечания</Label><Textarea id="r-notes" rows={2} value={f.notes} onChange={(e) => set({ notes: e.target.value })} /></div>
          </div>
        </Section>
      </div>
      <div className="space-y-4 xl:sticky xl:top-4 xl:self-start">
        <Section padded title="Калькулятор" description="Пересчитывается по текущим учётным ценам сырья.">
          <div className="grid grid-cols-2 gap-3">
            <Metric label="Себестоимость 1 шт" value={formatRub(calc.unitCostKop)} tone="olive" />
            <Metric label="Партия" value={formatRub(calc.batchCostKop)} />
            <Metric label="Гидратация" value={formatBp(calc.hydrationBp)} empty={calc.hydrationBp === null} />
            <Metric label="Рекоменд. цена" value={calc.recommendedPriceKop === null ? "—" : formatRub(calc.recommendedPriceKop)} empty={calc.recommendedPriceKop === null} hint={f.marginPct ? `маржа ${f.marginPct}%` : "задайте маржу"} />
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-1">
            <div className="grid gap-1.5"><Label htmlFor="r-pack">Упаковка на партию, ₽</Label><Input id="r-pack" className="num" inputMode="decimal" value={f.packaging} onChange={(e) => set({ packaging: e.target.value })} /></div>
            <div className="grid gap-1.5"><Label htmlFor="r-dir">Прямые затраты на партию, ₽</Label><Input id="r-dir" className="num" inputMode="decimal" value={f.direct} onChange={(e) => set({ direct: e.target.value })} /></div>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">Тесто: {(calc.doughMilli / 1000).toLocaleString("ru-RU")} · мука: {(calc.flourMilli / 1000).toLocaleString("ru-RU")} · сырьё: {formatRub(calc.rawCostKop)}</p>
          {calc.missingPrices.length > 0 && <p className="mt-2 text-xs text-warning">Нет цены: {calc.missingPrices.join(", ")} — себестоимость неполная.</p>}
        </Section>
        {err && <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{err}</p>}
        <div className="flex justify-end gap-2">
          {onDone && <Button variant="outline" onClick={onDone}>Отмена</Button>}
          <Button disabled={busy || !f.name.trim()} onClick={save}>{busy && <Loader2 className="animate-spin" />} Сохранить техкарту</Button>
        </div>
      </div>
    </div>
  );
}
