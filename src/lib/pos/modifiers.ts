/**
 * Модификаторы товаров кассы (молоко, сироп, доп. шот): правила выбора, цена и название строки чека.
 * Модуль чистый: одинаково работает на кассе (браузер) и на сервере, поэтому цена, которую видит кассир,
 * всегда совпадает с ценой, которую проверяет сервер.
 *
 * Модель для чека по 54-ФЗ: каждый модификатор не отдельная фискальная строка, а часть позиции:
 * в названии строки перечислены выбранные добавки, а цена строки уже включает надбавки.
 * Так сумма позиции в чеке равна сумме, которую заплатил гость, и не нужно подбирать ставку НДС добавке.
 */
import type { ConsumptionModifier } from "@/lib/calc/consumption";

export interface ModOption {
  id: string;
  name: string;
  priceDeltaKop: number;
  isDefault: boolean;
  /** Влияние на расход сырья. */
  effect?: ConsumptionModifier | null;
}

export interface ModGroup {
  id: string;
  name: string;
  required: boolean;
  minSelect: number;
  maxSelect: number;
  options: ModOption[];
}

/** Сколько вариантов нужно выбрать как минимум (обязательная группа — не меньше одного). */
export function effectiveMin(g: Pick<ModGroup, "required" | "minSelect" | "maxSelect">): number {
  const m = g.required ? Math.max(1, g.minSelect) : g.minSelect;
  return Math.min(m, g.maxSelect);
}

/** Варианты, выбранные заранее (отмечены «по умолчанию»), не больше максимума группы. */
export function defaultSelection(groups: ModGroup[]): string[] {
  return groups.flatMap((g) => g.options.filter((o) => o.isDefault).slice(0, g.maxSelect).map((o) => o.id));
}

/** Проверка выбора: возвращает текст ошибки по-русски или null, если всё в порядке. */
export function validateSelection(groups: ModGroup[], ids: string[]): string | null {
  if (new Set(ids).size !== ids.length) return "Модификатор выбран дважды";
  const known = new Map<string, string>();
  for (const g of groups) for (const o of g.options) known.set(o.id, g.id);
  for (const id of ids) if (!known.has(id)) return "Модификатор не относится к этому товару — обновите каталог кассы";
  for (const g of groups) {
    const n = ids.filter((id) => known.get(id) === g.id).length;
    const min = effectiveMin(g);
    if (n < min) return min === 1 ? `Выберите вариант: «${g.name}»` : `«${g.name}»: выберите не меньше ${min}`;
    if (n > g.maxSelect) return `«${g.name}»: не больше ${g.maxSelect}`;
  }
  return null;
}

/** Выбранные варианты в порядке групп и вариантов. */
export function selectedOptions(groups: ModGroup[], ids: string[]): (ModOption & { groupId: string; groupName: string })[] {
  const set = new Set(ids);
  return groups.flatMap((g) => g.options.filter((o) => set.has(o.id)).map((o) => ({ ...o, groupId: g.id, groupName: g.name })));
}

/** Цена одной единицы: базовая цена товара плюс надбавки выбранных вариантов. */
export function unitPriceWith(baseKop: number, options: Pick<ModOption, "priceDeltaKop">[]): number {
  return baseKop + options.reduce((a, o) => a + o.priceDeltaKop, 0);
}

/** Вариант «по умолчанию» без надбавки и без влияния на состав (например, «обычное молоко») в названии не нужен. */
export function isSilent(o: ModOption): boolean {
  const e = o.effect;
  const hasEffect = !!e && ((e.add?.length ?? 0) > 0 || (e.replace?.length ?? 0) > 0 || (e.remove?.length ?? 0) > 0 || e.scaleBp !== undefined);
  return o.isDefault && o.priceDeltaKop === 0 && !hasEffect;
}

/** Предел наименования позиции в фискальном чеке. */
export const MAX_LINE_NAME = 128;

/** Название строки чека: товар и выбранные добавки в скобках. */
export function lineNameWith(baseName: string, options: ModOption[]): string {
  const parts = options.filter((o) => !isSilent(o)).map((o) => o.name);
  const name = parts.length ? `${baseName} (${parts.join(", ")})` : baseName;
  // Наименование предмета расчёта в чеке (тег 1030) — не длиннее 128 символов.
  return name.length > MAX_LINE_NAME ? `${name.slice(0, MAX_LINE_NAME - 1)}…` : name;
}

/** Подпись выбранных добавок для строки чека на экране. */
export function modifiersLabel(options: ModOption[]): string {
  return options.filter((o) => !isSilent(o)).map((o) => (o.priceDeltaKop ? `${o.name} +${o.priceDeltaKop / 100} ₽` : o.name)).join(" · ");
}

/** Ключ набора добавок: одинаковые наборы объединяются в одну строку чека, разные — нет. */
export function selectionKey(ids: string[]): string {
  return [...ids].sort().join("|");
}

/** Расход сырья: эффекты выбранных вариантов в формате точки расширения списания. */
export function effectsOf(options: Pick<ModOption, "effect">[]): ConsumptionModifier[] {
  return options.flatMap((o) => (o.effect ? [o.effect] : []));
}
