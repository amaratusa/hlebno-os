"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Coffee, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { EmptyState, PageHeader, Pill, Section } from "@/components/kit/page";
import { useConfirm } from "@/components/kit/confirm";
import { api } from "@/lib/api-client";
import { formatRub } from "@/lib/money";

interface Effect {
  add?: { itemId: string; qtyMilli: number }[];
  replace?: { fromItemId: string; toItemId: string; factorBp?: number }[];
  remove?: string[];
  scaleBp?: number;
}
export interface GroupRow {
  id: string; name: string; required: boolean; minSelect: number; maxSelect: number; sortOrder: number; isActive: boolean; productIds: string[];
  options: { id: string; name: string; priceDeltaKop: number; isDefault: boolean; isActive: boolean; sortOrder: number; effect: Effect | null }[];
}
type Item = { id: string; name: string; unit: string };
type Product = { id: string; name: string };

/** Количество в тысячных долях единицы учёта: для кг и л это граммы и миллилитры, для остальных — штуки. */
const factor = (unit: string) => (unit === "кг" || unit === "л" ? 1 : 1000);
const unitLabel = (unit: string) => (unit === "кг" ? "г" : unit === "л" ? "мл" : unit);
const num = (v: string) => Number(v.replace(",", "."));

interface EffForm { add: { itemId: string; qty: string }[]; replace: { fromItemId: string; toItemId: string; pct: string }[]; remove: string[]; scalePct: string }
interface OptForm { id?: string; name: string; price: string; isDefault: boolean; isActive: boolean; effect: EffForm }
interface Form { id?: string; name: string; required: boolean; minSelect: string; maxSelect: string; isActive: boolean; productIds: string[]; options: OptForm[] }

const emptyEffect = (): EffForm => ({ add: [], replace: [], remove: [], scalePct: "" });
const emptyForm = (): Form => ({ name: "", required: false, minSelect: "0", maxSelect: "1", isActive: true, productIds: [], options: [{ name: "", price: "0", isDefault: false, isActive: true, effect: emptyEffect() }] });

function toForm(g: GroupRow, items: Map<string, Item>): Form {
  return {
    id: g.id, name: g.name, required: g.required, minSelect: String(g.minSelect), maxSelect: String(g.maxSelect), isActive: g.isActive, productIds: g.productIds,
    options: g.options.map((o) => ({
      id: o.id, name: o.name, price: String(o.priceDeltaKop / 100), isDefault: o.isDefault, isActive: o.isActive,
      effect: {
        add: (o.effect?.add ?? []).map((a) => ({ itemId: a.itemId, qty: String(a.qtyMilli / factor(items.get(a.itemId)?.unit ?? "шт")) })),
        replace: (o.effect?.replace ?? []).map((r) => ({ fromItemId: r.fromItemId, toItemId: r.toItemId, pct: String((r.factorBp ?? 10000) / 100) })),
        remove: o.effect?.remove ?? [],
        scalePct: o.effect?.scaleBp ? String(o.effect.scaleBp / 100) : "",
      },
    })),
  };
}

function toBody(f: Form, items: Map<string, Item>) {
  return {
    name: f.name.trim(), required: f.required, minSelect: Math.max(0, Math.round(num(f.minSelect) || 0)), maxSelect: Math.max(1, Math.round(num(f.maxSelect) || 1)),
    sortOrder: 0, isActive: f.isActive, productIds: f.productIds,
    options: f.options.map((o, i) => {
      const add = o.effect.add.filter((a) => a.itemId && num(a.qty) > 0).map((a) => ({ itemId: a.itemId, qtyMilli: Math.round(num(a.qty) * factor(items.get(a.itemId)?.unit ?? "шт")) }));
      const replace = o.effect.replace.filter((r) => r.fromItemId && r.toItemId).map((r) => ({ fromItemId: r.fromItemId, toItemId: r.toItemId, factorBp: Math.round((num(r.pct) || 100) * 100) }));
      const remove = o.effect.remove.filter(Boolean);
      const scaleBp = num(o.effect.scalePct) > 0 ? Math.round(num(o.effect.scalePct) * 100) : undefined;
      const has = add.length || replace.length || remove.length || scaleBp;
      return {
        id: o.id ?? null, name: o.name.trim(), priceDeltaKop: Math.max(0, Math.round((num(o.price) || 0) * 100)), isDefault: o.isDefault, isActive: o.isActive, sortOrder: i * 10,
        effect: has ? { ...(add.length ? { add } : {}), ...(replace.length ? { replace } : {}), ...(remove.length ? { remove } : {}), ...(scaleBp ? { scaleBp } : {}) } : null,
      };
    }),
  };
}

const sel = "h-9 min-w-0 rounded-lg border bg-background px-2 text-sm";

export function ModifiersView({ groups, products, items, canEdit }: { groups: GroupRow[]; products: Product[]; items: Item[]; canEdit: boolean }) {
  const router = useRouter();
  const confirm = useConfirm();
  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const productName = useMemo(() => new Map(products.map((p) => [p.id, p.name])), [products]);
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");

  async function save() {
    if (!form) return;
    setBusy(true);
    try {
      const body = toBody(form, itemMap);
      if (form.id) await api("PATCH", `/modifier-groups/${form.id}`, body);
      else await api("POST", "/modifier-groups", body);
      toast.success("Группа модификаторов сохранена");
      setForm(null);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Ошибка");
    } finally { setBusy(false); }
  }

  async function remove(g: GroupRow) {
    if (!(await confirm({ title: `Удалить группу «${g.name}»?`, description: "Если группа уже была в чеках, удалить её нельзя — отключите её.", confirmLabel: "Удалить", destructive: true }))) return;
    try { await api("DELETE", `/modifier-groups/${g.id}`); toast.success("Группа удалена"); router.refresh(); } catch (e) { toast.error(e instanceof Error ? e.message : "Ошибка"); }
  }

  const setOpt = (i: number, patch: Partial<OptForm>) => setForm((f) => f && { ...f, options: f.options.map((o, j) => (j === i ? { ...o, ...patch } : o)) });
  const setEff = (i: number, patch: Partial<EffForm>) => setForm((f) => f && { ...f, options: f.options.map((o, j) => (j === i ? { ...o, effect: { ...o.effect, ...patch } } : o)) });
  const itemSelect = (value: string, onChange: (v: string) => void, label: string) => (
    <select className={`${sel} min-w-36 flex-1`} value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
      <option value="">{label}…</option>
      {items.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}
    </select>
  );

  return (
    <>
      <PageHeader
        title="Модификаторы товаров"
        description="Молоко, сиропы, дополнительный шот: группы вариантов для кассы. Вариант меняет цену позиции и расход сырья по техкарте при продаже. Размер напитка ведётся отдельными товарами (Капучино 300 / 400 мл)."
        actions={canEdit && <Button size="sm" onClick={() => setForm(emptyForm())}><Plus /> Группа</Button>}
      />
      {groups.length === 0 ? (
        <Section padded><EmptyState icon={<Coffee />} title="Групп модификаторов нет" description="Создайте группу, например «Молоко» с вариантами «обычное», «овсяное +60 ₽», и привяжите её к напиткам." /></Section>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {groups.map((g) => (
            <Section key={g.id} padded title={<span className="flex flex-wrap items-center gap-2">{g.name}{g.required ? <Pill tone="olive">обязательная</Pill> : <Pill>по желанию</Pill>}{!g.isActive && <Pill tone="warning">отключена</Pill>}</span>}
              description={`Выбор: от ${g.required ? Math.max(1, g.minSelect) : g.minSelect} до ${g.maxSelect} · товаров: ${g.productIds.length}`}
              actions={canEdit && (
                <div className="flex gap-1">
                  <Button size="sm" variant="outline" onClick={() => setForm(toForm(g, itemMap))}><Pencil /> Изменить</Button>
                  <Button size="icon" variant="ghost" className="size-8" aria-label="Удалить группу" onClick={() => remove(g)}><Trash2 /></Button>
                </div>
              )}>
              <ul className="space-y-1.5 text-sm">
                {g.options.map((o) => (
                  <li key={o.id} className={`flex items-center justify-between gap-2 ${o.isActive ? "" : "text-muted-foreground line-through"}`}>
                    <span className="min-w-0 truncate">{o.name}{o.isDefault && <span className="ml-1.5 text-xs text-olive no-underline">по умолчанию</span>}</span>
                    <span className="num shrink-0">{o.priceDeltaKop ? `+${formatRub(o.priceDeltaKop)}` : "0 ₽"}</span>
                  </li>
                ))}
              </ul>
              {g.productIds.length > 0 && <p className="mt-3 line-clamp-2 text-xs text-muted-foreground">{g.productIds.map((id) => productName.get(id)).filter(Boolean).join(", ")}</p>}
            </Section>
          ))}
        </div>
      )}

      <Dialog open={!!form} onOpenChange={(o) => !o && setForm(null)}>
        <DialogContent className="max-h-[92dvh] gap-3 overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{form?.id ? "Группа модификаторов" : "Новая группа модификаторов"}</DialogTitle>
            <DialogDescription>Цена варианта добавляется к цене товара. «Состав» меняет расход сырья при продаже (только у товаров в режиме «по техкарте»).</DialogDescription>
          </DialogHeader>
          {form && (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto]">
                <label className="space-y-1 text-sm">Название<Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Молоко" /></label>
                <label className="space-y-1 text-sm">Минимум<Input type="number" min={0} className="w-24" value={form.minSelect} onChange={(e) => setForm({ ...form, minSelect: e.target.value })} /></label>
                <label className="space-y-1 text-sm">Максимум<Input type="number" min={1} className="w-24" value={form.maxSelect} onChange={(e) => setForm({ ...form, maxSelect: e.target.value })} /></label>
              </div>
              <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
                <label className="flex items-center gap-2"><input type="checkbox" className="size-4" checked={form.required} onChange={(e) => setForm({ ...form, required: e.target.checked })} /> Обязательная: без выбора чек не пробить</label>
                <label className="flex items-center gap-2"><input type="checkbox" className="size-4" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} /> Активна</label>
              </div>

              <div className="space-y-2">
                <div className="text-sm font-medium">Варианты</div>
                {form.options.map((o, i) => (
                  <div key={i} className="space-y-2 rounded-xl border p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Input className="min-w-40 flex-1" value={o.name} onChange={(e) => setOpt(i, { name: e.target.value })} placeholder="Овсяное молоко" aria-label="Название варианта" />
                      <div className="flex items-center gap-1"><span className="text-sm text-muted-foreground">+</span><Input type="number" min={0} className="w-24" value={o.price} onChange={(e) => setOpt(i, { price: e.target.value })} aria-label="Надбавка, ₽" /><span className="text-sm text-muted-foreground">₽</span></div>
                      <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" className="size-4" checked={o.isDefault} onChange={(e) => setOpt(i, { isDefault: e.target.checked })} /> по умолчанию</label>
                      <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" className="size-4" checked={o.isActive} onChange={(e) => setOpt(i, { isActive: e.target.checked })} /> активен</label>
                      <Button size="icon" variant="ghost" className="size-8" aria-label="Убрать вариант" onClick={() => setForm({ ...form, options: form.options.filter((_, j) => j !== i) })}><Trash2 /></Button>
                    </div>
                    <details className="text-sm" open={o.effect.add.length + o.effect.replace.length + o.effect.remove.length > 0 || !!o.effect.scalePct}>
                      <summary className="cursor-pointer text-muted-foreground">Состав: что меняется в расходе сырья</summary>
                      <div className="mt-2 space-y-2">
                        {o.effect.replace.map((r, k) => (
                          <div key={`r${k}`} className="flex flex-wrap items-center gap-1.5">
                            <span className="w-20 text-muted-foreground">Заменить</span>
                            {itemSelect(r.fromItemId, (v) => setEff(i, { replace: o.effect.replace.map((x, y) => (y === k ? { ...x, fromItemId: v } : x)) }), "Что")}
                            <span>→</span>
                            {itemSelect(r.toItemId, (v) => setEff(i, { replace: o.effect.replace.map((x, y) => (y === k ? { ...x, toItemId: v } : x)) }), "На что")}
                            <Input type="number" className="w-20" value={r.pct} onChange={(e) => setEff(i, { replace: o.effect.replace.map((x, y) => (y === k ? { ...x, pct: e.target.value } : x)) })} aria-label="Количество, %" /><span>%</span>
                            <Button size="icon" variant="ghost" className="size-8" aria-label="Убрать" onClick={() => setEff(i, { replace: o.effect.replace.filter((_, y) => y !== k) })}><Trash2 /></Button>
                          </div>
                        ))}
                        {o.effect.add.map((a, k) => (
                          <div key={`a${k}`} className="flex flex-wrap items-center gap-1.5">
                            <span className="w-20 text-muted-foreground">Добавить</span>
                            {itemSelect(a.itemId, (v) => setEff(i, { add: o.effect.add.map((x, y) => (y === k ? { ...x, itemId: v } : x)) }), "Сырьё")}
                            <Input type="number" className="w-20" value={a.qty} onChange={(e) => setEff(i, { add: o.effect.add.map((x, y) => (y === k ? { ...x, qty: e.target.value } : x)) })} aria-label="Количество" />
                            <span className="w-8">{unitLabel(itemMap.get(a.itemId)?.unit ?? "")}</span>
                            <Button size="icon" variant="ghost" className="size-8" aria-label="Убрать" onClick={() => setEff(i, { add: o.effect.add.filter((_, y) => y !== k) })}><Trash2 /></Button>
                          </div>
                        ))}
                        {o.effect.remove.map((r, k) => (
                          <div key={`x${k}`} className="flex flex-wrap items-center gap-1.5">
                            <span className="w-20 text-muted-foreground">Убрать</span>
                            {itemSelect(r, (v) => setEff(i, { remove: o.effect.remove.map((x, y) => (y === k ? v : x)) }), "Сырьё")}
                            <Button size="icon" variant="ghost" className="size-8" aria-label="Убрать" onClick={() => setEff(i, { remove: o.effect.remove.filter((_, y) => y !== k) })}><Trash2 /></Button>
                          </div>
                        ))}
                        <div className="flex flex-wrap items-center gap-2">
                          <Button size="sm" variant="outline" onClick={() => setEff(i, { replace: [...o.effect.replace, { fromItemId: "", toItemId: "", pct: "100" }] })}>+ Замена</Button>
                          <Button size="sm" variant="outline" onClick={() => setEff(i, { add: [...o.effect.add, { itemId: "", qty: "" }] })}>+ Добавка</Button>
                          <Button size="sm" variant="outline" onClick={() => setEff(i, { remove: [...o.effect.remove, ""] })}>+ Убрать</Button>
                          <label className="ml-auto flex items-center gap-1.5">Объём всего состава<Input type="number" className="w-20" value={o.effect.scalePct} placeholder="100" onChange={(e) => setEff(i, { scalePct: e.target.value })} />%</label>
                        </div>
                      </div>
                    </details>
                  </div>
                ))}
                <Button size="sm" variant="outline" onClick={() => setForm({ ...form, options: [...form.options, { name: "", price: "0", isDefault: false, isActive: true, effect: emptyEffect() }] })}><Plus /> Вариант</Button>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2"><div className="text-sm font-medium">Товары ({form.productIds.length})</div><Input className="h-8 w-48" placeholder="Поиск" value={q} onChange={(e) => setQ(e.target.value)} /></div>
                <div className="grid max-h-48 gap-1 overflow-y-auto rounded-xl border p-2 sm:grid-cols-2">
                  {products.filter((p) => p.name.toLowerCase().includes(q.trim().toLowerCase())).map((p) => (
                    <label key={p.id} className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={form.productIds.includes(p.id)} onChange={(e) => setForm({ ...form, productIds: e.target.checked ? [...form.productIds, p.id] : form.productIds.filter((x) => x !== p.id) })} /> <span className="truncate">{p.name}</span></label>
                  ))}
                </div>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setForm(null)}>Отмена</Button>
            <Button onClick={save} disabled={busy || !form?.name.trim() || !form?.options.length || form.options.some((o) => !o.name.trim())}>Сохранить</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
