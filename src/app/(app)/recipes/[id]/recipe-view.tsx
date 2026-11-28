"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeft, CopyPlus, Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Metric, PageHeader, Pill, Section } from "@/components/kit/page";
import { Attachments } from "@/components/kit/attachments";
import { useConfirm } from "@/components/kit/confirm";
import { api } from "@/lib/api-client";
import { formatBp, formatRub } from "@/lib/money";
import { formatDate, formatDateTime } from "@/lib/dates";
import { formatQty, INGREDIENT_ROLE_LABELS, RECIPE_STATUS_LABELS } from "@/lib/labels";
import { scaleIngredients, type RecipeCost } from "@/lib/calc/recipe";
import { WriteOffSection } from "../../assortment/[id]/product-card";
import { RecipeEditor, type ItemOpt, type RecipeData } from "../recipe-editor";

type Opt = { value: string; label: string };
interface Data {
  recipe: RecipeData & { id: string; name: string; version: number; status: keyof typeof RECIPE_STATUS_LABELS; yieldQty: number; product: { id: string; name: string; priceKop: number | null; writeOffMode?: "FINISHED_STOCK" | "TECH_CARD" } | null; cost: RecipeCost; ingredients: { itemId: string; qtyMilli: number; role: keyof typeof INGREDIENT_ROLE_LABELS; comment: string | null; item: { name: string; unit: string } }[] };
  versions: { id: string; version: number; status: keyof typeof RECIPE_STATUS_LABELS; updatedAt: string }[];
  attachments: { id: string; fileName: string; sizeBytes: number; mimeType: string; createdAt: string }[];
  batches: { id: string; date: string; actualQty: number | null; defectQty: number; batchCode: string | null; batchCostKop: number | null; unitCostKop: number | null }[];
  canEdit: boolean;
}

export function RecipeView({ data, products, items }: { data: Data; products: Opt[]; items: ItemOpt[] }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [edit, setEdit] = useState(false);
  const [units, setUnits] = useState(String(data.recipe.yieldQty));
  const r = data.recipe;
  const c = r.cost;
  const scaled = scaleIngredients({ yieldQty: r.yieldQty, ingredients: c.ingredients }, Math.max(0, Number(units) || 0));
  const price = r.product?.priceKop ?? null;

  return (
    <>
      <Link href="/recipes" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> Техкарты</Link>
      <PageHeader
        title={`${r.name} · v${r.version}`}
        eyebrow={<Pill tone={r.status === "ACTIVE" ? "olive" : r.status === "DRAFT" ? "warning" : "neutral"}>{RECIPE_STATUS_LABELS[r.status]}</Pill>}
        description={r.product ? <>Товар: <Link className="hover:underline" href={`/assortment/${r.product.id}`}>{r.product.name}</Link></> : "Не связана с товаром"}
        actions={data.canEdit && !edit && (
          <>
            <Button size="sm" variant="outline" onClick={async () => {
              if (!(await confirm({ title: "Удалить техкарту?", description: "Техкарту, по которой были производственные задания, удалить нельзя — переведите её в архив.", confirmLabel: "Удалить", destructive: true }))) return;
              try { await api("DELETE", `/recipes/${r.id}`); toast.success("Удалено"); router.push("/recipes"); } catch (e) { toast.error(e instanceof Error ? e.message : "Ошибка"); }
            }}><Trash2 /> Удалить</Button>
            <Button size="sm" variant="outline" onClick={async () => {
              const v = await api<{ id: string }>("POST", `/recipes/${r.id}/versions`); toast.success("Создана новая версия (черновик)"); router.push(`/recipes/${v.id}`);
            }}><CopyPlus /> Новая версия</Button>
            <Button size="sm" onClick={() => setEdit(true)}><Pencil /> Изменить</Button>
          </>
        )}
      />
      {edit ? (
        <RecipeEditor initial={r} products={products} items={items} onDone={() => setEdit(false)} />
      ) : (
        <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Metric label="Себестоимость 1 шт" value={formatRub(c.unitCostKop)} tone="olive" hint={c.missingPrices.length ? "неполная — нет цен" : "по учётным ценам"} />
              <Metric label="Партия" value={formatRub(c.batchCostKop)} hint={`выход ${r.yieldQty} шт${r.lossBp ? `, потери ${formatBp(r.lossBp)}` : ""}`} />
              <Metric label="Гидратация" value={formatBp(c.hydrationBp)} empty={c.hydrationBp === null} />
              <Metric label={price !== null ? "Маржа при текущей цене" : "Рекомендуемая цена"} value={price !== null && price > 0 ? formatBp(Math.round(((price - c.unitCostKop) * 10000) / price)) : c.recommendedPriceKop === null ? "—" : formatRub(c.recommendedPriceKop)} hint={price !== null ? `цена ${formatRub(price)}` : r.targetMarginBp ? `при марже ${formatBp(r.targetMarginBp)}` : undefined} />
            </div>
            <Section title="Состав">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-xs text-muted-foreground"><tr className="border-b">
                    <th className="px-3 py-2 text-left font-medium">Сырьё</th><th className="px-3 py-2 text-right font-medium">Кол-во</th>
                    <th className="px-3 py-2 text-right font-medium">Пекарский %</th><th className="px-3 py-2 text-right font-medium">Стоимость</th>
                  </tr></thead>
                  <tbody>
                    {c.ingredients.map((i, idx) => (
                      <tr key={idx} className="border-b last:border-0">
                        <td className="px-3 py-2">{i.name} <span className="text-xs text-muted-foreground">{INGREDIENT_ROLE_LABELS[i.role]}</span>{r.ingredients[idx]?.comment && <div className="text-xs text-muted-foreground">{r.ingredients[idx].comment}</div>}</td>
                        <td className="num px-3 py-2 text-right">{formatQty(i.qtyMilli, i.unit)}</td>
                        <td className="num px-3 py-2 text-right">{formatBp(i.bakersBp)}</td>
                        <td className="num px-3 py-2 text-right">{i.costKop === null ? <span className="text-warning">нет цены</span> : formatRub(i.costKop)}</td>
                      </tr>
                    ))}
                    {r.packagingCostKop ? <tr className="border-b"><td className="px-3 py-2 text-muted-foreground" colSpan={3}>Упаковка на партию</td><td className="num px-3 py-2 text-right">{formatRub(r.packagingCostKop)}</td></tr> : null}
                    {r.directCostKop ? <tr className="border-b"><td className="px-3 py-2 text-muted-foreground" colSpan={3}>Прямые затраты на партию</td><td className="num px-3 py-2 text-right">{formatRub(r.directCostKop)}</td></tr> : null}
                  </tbody>
                </table>
              </div>
            </Section>
            <Section padded title="Технология">
              <dl className="grid gap-3 text-sm sm:grid-cols-3">
                {([["Закваска", r.starterType], ["Температура теста", r.doughTempC != null ? `${r.doughTempC} °C` : null], ["Брожение", r.fermentation], ["Расстойка", r.proofing],
                  ["Выпечка", r.bakeTempC != null ? `${r.bakeTempC} °C${r.bakeMinutes ? `, ${r.bakeMinutes} мин` : ""}` : r.bakeMinutes ? `${r.bakeMinutes} мин` : null], ["Вес изделия", r.unitWeightGrams ? `${r.unitWeightGrams} г` : null]] as const).map(([k, v]) => (
                  <div key={k}><dt className="text-xs text-muted-foreground">{k}</dt><dd>{v ?? "—"}</dd></div>
                ))}
              </dl>
              {r.steps && <div className="mt-4 border-t pt-4 text-sm whitespace-pre-line">{r.steps}</div>}
              {r.notes && <p className="mt-3 text-sm text-muted-foreground">{r.notes}</p>}
            </Section>
            <Section title="Партии (выпуск по этой версии)">
              {data.batches.length ? (
                <ul className="divide-y text-sm">
                  {data.batches.map((b) => (
                    <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                      <span>{formatDate(b.date)}{b.batchCode ? ` · партия ${b.batchCode}` : ""} · выпуск {b.actualQty ?? 0} шт{b.defectQty ? `, брак ${b.defectQty}` : ""}</span>
                      <span className="num text-muted-foreground">{b.unitCostKop != null ? `${formatRub(b.unitCostKop)}/шт` : ""}</span>
                    </li>
                  ))}
                </ul>
              ) : <p className="px-4 py-6 text-sm text-muted-foreground">Выпусков ещё не было.</p>}
            </Section>
          </div>
          <div className="space-y-4">
            <Section padded title="Расчёт на количество">
              <div className="grid gap-1.5"><Label htmlFor="sc">Нужно изделий, шт</Label><Input id="sc" className="num w-32" inputMode="numeric" value={units} onChange={(e) => setUnits(e.target.value)} /></div>
              <ul className="mt-3 divide-y text-sm">
                {scaled.map((s, i) => <li key={i} className="flex justify-between py-1.5"><span>{s.name}</span><span className="num">{formatQty(s.qtyMilli, s.unit)}</span></li>)}
              </ul>
            </Section>
            {r.product && (
              <WriteOffSection productId={r.product.id} mode={r.product.writeOffMode ?? "FINISHED_STOCK"} hasActiveRecipe={data.versions.some((v) => v.status === "ACTIVE")} canEdit={data.canEdit} />
            )}
            <Section padded title="Версии">
              <ul className="space-y-1 text-sm">
                {data.versions.map((v) => (
                  <li key={v.id} className="flex items-center justify-between gap-2">
                    {v.id === r.id ? <b>v{v.version} (открыта)</b> : <Link className="hover:underline" href={`/recipes/${v.id}`}>v{v.version}</Link>}
                    <span className="flex items-center gap-2 text-xs text-muted-foreground">{formatDateTime(v.updatedAt)} <Pill tone={v.status === "ACTIVE" ? "olive" : "neutral"}>{RECIPE_STATUS_LABELS[v.status]}</Pill></span>
                  </li>
                ))}
              </ul>
            </Section>
            <Section padded title="Фото и файлы">
              <Attachments entityType="recipe" entityId={r.id} items={data.attachments} canEdit={data.canEdit} />
            </Section>
          </div>
        </div>
      )}
    </>
  );
}
