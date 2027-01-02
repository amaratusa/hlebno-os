"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeft, Boxes, ImageIcon, NotebookPen, Pencil, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, Metric, PageHeader, Pill, Section } from "@/components/kit/page";
import { EntityFormDialog } from "@/components/kit/entity-form";
import { PUBLIC_PRODUCT_COVER } from "@/lib/catalog/product-cover";
import { Attachments } from "@/components/kit/attachments";
import { useConfirm } from "@/components/kit/confirm";
import { api } from "@/lib/api-client";
import { formatBp, formatRub } from "@/lib/money";
import { RECIPE_STATUS_LABELS, WRITE_OFF_MODE_LABELS } from "@/lib/labels";
import { productFields } from "../fields";
import type { ProductRow } from "../products-view";

type Opt = { value: string; label: string };
interface Data {
  product: ProductRow & { description: string | null; composition: string | null; allergens: string | null; nutrition: string | null; storage: string | null; shelfLifeHours: number | null; barcode: string | null; outletIds: string[]; supplier: { id: string; name: string } | null; requiresMarking: boolean; needsKitchen?: boolean; isWeighted: boolean; writeOffMode: keyof typeof WRITE_OFF_MODE_LABELS };
  recipes: { id: string; name: string; version: number; status: keyof typeof RECIPE_STATUS_LABELS }[];
  stockItem: { id: string; name: string; unit: string } | null;
  modifierGroups?: { id: string; name: string; required: boolean; isActive: boolean; options: string[] }[];
}

export function ProductCard({ data, attachments, covers, options, canEdit, canRecipes, canWarehouse }: {
  data: Data; attachments: { id: string; fileName: string; sizeBytes: number; mimeType: string; createdAt: string }[];
  covers: { id: string; fileName: string; sizeBytes: number; mimeType: string; createdAt: string }[];
  options: { categories: Opt[]; suppliers: Opt[]; outlets: Opt[] }; canEdit: boolean; canRecipes: boolean; canWarehouse: boolean;
}) {
  const router = useRouter();
  const confirm = useConfirm();
  const [edit, setEdit] = useState(false);
  const p = data.product;
  const prefix = p.category?.skuPrefix ?? (p.category ? null : "ТОВ");
  const skuMismatch = !!prefix && !!p.sku && !p.sku.startsWith(`${prefix}-`);
  const outlets = p.outletIds.length ? options.outlets.filter((o) => p.outletIds.includes(o.value)).map((o) => o.label).join(", ") : "Все точки";
  const info: [string, string | null][] = [
    ["Категория", p.category?.name ?? null], ["Артикул", p.sku], ["Штрихкод", p.barcode], ["Код PLU (весы)", (p.pluCode as string | null) ?? null], ["Прежний код", (p.prevSku as string | null) ?? null], ["Единица", p.unit + (p.isWeighted ? " (весовой)" : "")],
    ["Вес / выход", p.weightGrams ? `${p.weightGrams} г` : null], ["Срок годности", p.shelfLifeHours ? `${p.shelfLifeHours} ч` : null], ["Хранение", p.storage],
    ["Списание при продаже", WRITE_OFF_MODE_LABELS[p.writeOffMode] ?? null], ["Поставщик", p.supplier?.name ?? "Собственное производство"], ["Точки продаж", outlets], ["Маркировка", p.requiresMarking ? "Требуется" : "Не требуется"], ["Кухня (KDS)", p.needsKitchen ? "Готовится на кухне — показывается на KDS" : "Не готовится на кухне"],
  ];

  return (
    <>
      <Link href="/assortment" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> Ассортимент</Link>
      <PageHeader
        title={p.name}
        eyebrow={<div className="flex flex-wrap gap-1"><Pill tone="info"><span className="num font-semibold" data-testid="card-sku">{p.sku ?? "без артикула"}</span></Pill>{p.isActive ? <Pill tone="olive">В продаже</Pill> : <Pill>Снят с продажи</Pill>}{p.showOnSite && <Pill tone="info">На сайте</Pill>}{p.needsKitchen && <Pill tone="olive">Кухня</Pill>}</div>}
        actions={canEdit && (
          <>
            <Button size="sm" variant="outline" onClick={async () => {
              if (!(await confirm({ title: "Удалить товар?", description: "Товар, который уже есть в продажах, заказах или техкартах, удалить нельзя — снимите его с продажи.", confirmLabel: "Удалить", destructive: true }))) return;
              try { await api("DELETE", `/products/${p.id}`); toast.success("Товар удалён"); router.push("/assortment"); } catch (e) { toast.error(e instanceof Error ? e.message : "Ошибка"); }
            }}><Trash2 /> Удалить</Button>
            <Button size="sm" onClick={() => setEdit(true)}><Pencil /> Изменить</Button>
          </>
        )}
      />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Metric label="Цена" value={p.priceKop === null ? "—" : formatRub(p.priceKop)} empty={p.priceKop === null} />
        <Metric label="Себестоимость" value={p.costKop === null ? "—" : formatRub(p.costKop)} hint={p.costSource === "recipe" ? "по действующей техкарте" : p.costSource === "manual" ? "введена вручную" : "нет техкарты и ручной оценки"} empty={p.costKop === null} />
        <Metric label="Маржа" value={formatBp(p.marginBp)} tone={p.marginBp !== null && p.marginBp < 3000 ? "danger" : "olive"} empty={p.marginBp === null} />
        <Metric label="Наценка" value={formatBp(p.markupBp)} empty={p.markupBp === null} />
      </div>
      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <div className="space-y-4">
          <Section padded title="Карточка">
            {skuMismatch && (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning/40 bg-warning-soft px-3 py-2 text-sm" data-testid="sku-mismatch">
                <span>Артикул {p.sku} не совпадает с префиксом категории «{p.category?.name ?? "без категории"}» ({prefix}). Так и задумано: при переносе артикул не меняется, чтобы не ломать историю и этикетки.</span>
                {canEdit && (
                  <Button size="sm" variant="outline" onClick={async () => {
                    if (!(await confirm({ title: "Переприсвоить артикул?", description: `Товар получит новый артикул ${prefix}-… по текущей категории. Прежний ${p.sku} сохранится в карточке и будет находиться при импорте. Этикетки с прежним артикулом нужно будет перепечатать.`, confirmLabel: "Переприсвоить" }))) return;
                    try { const r = await api<{ sku: string }>("POST", `/products/${p.id}/reassign-sku`); toast.success(`Новый артикул: ${r.sku}`); router.refresh(); } catch (e) { toast.error(e instanceof Error ? e.message : "Ошибка"); }
                  }}><RefreshCw /> Переприсвоить</Button>
                )}
              </div>
            )}
            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              {info.map(([k, v]) => (
                <div key={k} className="flex justify-between gap-3 border-b border-dashed py-1.5 sm:block sm:border-0 sm:py-0">
                  <dt className="text-xs text-muted-foreground">{k}</dt>
                  <dd className="text-right sm:text-left">{v ?? "—"}</dd>
                </div>
              ))}
            </dl>
            {(p.description || p.composition || p.allergens || p.nutrition) && (
              <div className="mt-4 space-y-3 border-t pt-4 text-sm">
                {p.description && <p>{p.description}</p>}
                {p.composition && <p><span className="text-muted-foreground">Состав: </span>{p.composition}</p>}
                {p.allergens && <p><span className="text-muted-foreground">Аллергены: </span>{p.allergens}</p>}
                {p.nutrition && <p><span className="text-muted-foreground">Пищевая ценность: </span>{p.nutrition}</p>}
              </div>
            )}
          </Section>
          <Section padded title="Фото на экране покупателя" description="Только фото из этого раздела попадают на кассу и экран покупателя.">
            <Attachments entityType={PUBLIC_PRODUCT_COVER} entityId={p.id} items={covers} canEdit={canEdit} icon={<ImageIcon />} publishPhoto />
          </Section>
          <Section padded title="Служебные файлы" description="Декларации, этикетки и другие файлы. Покупатели их не видят.">
            <Attachments entityType="product" entityId={p.id} items={attachments} canEdit={canEdit} icon={<ImageIcon />} />
          </Section>
        </div>
        <div className="space-y-4">
          <Section padded title="Техкарты" actions={canRecipes && <Button size="sm" variant="outline" asChild><Link href={`/recipes/new?productId=${p.id}`}>Новая техкарта</Link></Button>}>
            {data.recipes.length ? (
              <ul className="divide-y text-sm">
                {data.recipes.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-2 py-2">
                    <Link className="hover:underline" href={`/recipes/${r.id}`}>{r.name} · v{r.version}</Link>
                    <Pill tone={r.status === "ACTIVE" ? "olive" : "neutral"}>{RECIPE_STATUS_LABELS[r.status]}</Pill>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState icon={<NotebookPen />} title="Нет техкарты" description="Без техкарты себестоимость берётся из ручной оценки." />
            )}
          </Section>
          <Section padded title="Модификаторы на кассе" description="Молоко, сиропы, добавки: при нажатии на товар касса предложит выбрать варианты">
            {data.modifierGroups?.length ? (
              <ul className="space-y-1 text-sm">
                {data.modifierGroups.map((g) => <li key={g.id}><span className="font-medium">{g.name}</span>{g.required ? " (обязательно)" : ""}{!g.isActive ? " — отключена" : ""}: <span className="text-muted-foreground">{g.options.join(", ")}</span></li>)}
              </ul>
            ) : <p className="text-sm text-muted-foreground">Модификаторы не подключены.</p>}
            <Link className="mt-2 inline-block text-sm text-olive hover:underline" href="/assortment/modifiers">Настроить модификаторы →</Link>
          </Section>
          <WriteOffSection productId={p.id} mode={p.writeOffMode} hasActiveRecipe={p.recipeId !== null} canEdit={canEdit} />
          {canWarehouse && (
            <Section padded title="Склад готовой продукции">
              {data.stockItem ? (
                <p className="text-sm">Позиция «{data.stockItem.name}» ({data.stockItem.unit}). Выпуск по производственным заданиям приходуется на склад. <Link className="text-olive hover:underline" href="/warehouse">Остатки →</Link></p>
              ) : (
                <div className="space-y-2 text-sm">
                  <p className="text-muted-foreground">Остатки готовой продукции не ведутся.</p>
                  {canEdit && <Button size="sm" variant="outline" onClick={async () => { await api("POST", `/products/${p.id}/stock-item`); toast.success("Складская позиция создана"); router.refresh(); }}><Boxes /> Вести остатки</Button>}
                </div>
              )}
            </Section>
          )}
        </div>
      </div>
      <EntityFormDialog
        open={edit}
        onOpenChange={setEdit}
        title="Изменить товар"
        fields={productFields(options)}
        initial={p as never}
        onSubmit={async (payload) => { await api("PATCH", `/products/${p.id}`, payload); toast.success("Сохранено"); router.refresh(); }}
      />
    </>
  );
}

/** Режим списания при продаже: готовое изделие со склада или сырьё по техкарте. */
export function WriteOffSection({ productId, mode, hasActiveRecipe, canEdit }: { productId: string; mode: keyof typeof WRITE_OFF_MODE_LABELS; hasActiveRecipe: boolean; canEdit: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const next = mode === "TECH_CARD" ? "FINISHED_STOCK" : "TECH_CARD";
  return (
    <Section padded title="Списание при продаже">
      <p className="text-sm">
        <Pill tone={mode === "TECH_CARD" ? "info" : "neutral"}>{WRITE_OFF_MODE_LABELS[mode]}</Pill>
      </p>
      <p className="mt-2 text-sm text-muted-foreground">
        {mode === "TECH_CARD"
          ? "На кассе при продаже со склада точки списывается сырьё действующей техкарты (с вложенными заготовками), себестоимость берётся из цен сырья."
          : "На кассе при продаже со склада точки списывается готовое изделие, выпущенное заранее по производственному заданию."}
      </p>
      {mode === "TECH_CARD" && !hasActiveRecipe && <p className="mt-2 rounded-md border border-warning/40 bg-warning-soft px-3 py-2 text-sm">Нет действующей техкарты: сырьё не будет списано. Создайте техкарту и переведите её в статус «Действующая».</p>}
      {canEdit && (
        <Button size="sm" variant="outline" className="mt-3" disabled={busy} onClick={async () => {
          setBusy(true);
          try { await api("PATCH", `/products/${productId}`, { writeOffMode: next }); toast.success(`Режим: ${WRITE_OFF_MODE_LABELS[next].toLowerCase()}`); router.refresh(); } catch (e) { toast.error(e instanceof Error ? e.message : "Ошибка"); } finally { setBusy(false); }
        }}>{next === "TECH_CARD" ? "Списывать по техкарте" : "Списывать готовое изделие"}</Button>
      )}
    </Section>
  );
}
