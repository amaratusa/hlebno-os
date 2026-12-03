/**
 * Артикулы товаров: ПРЕФИКС-0001. Префикс задаётся у категории (2–4 заглавные буквы или цифры),
 * номер — по атомарному счётчику префикса. Чистые функции без доступа к базе.
 */

/** Префикс для товаров без категории (зарезервирован, категория его взять не может). */
export const NO_CATEGORY_PREFIX = "ТОВ";
export const SKU_PREFIX_RE = /^[A-ZА-ЯЁ0-9]{2,4}$/;
export const SKU_DIGITS = 4;

export function normalizePrefix(v: string | null | undefined): string | null {
  const s = (v ?? "").toUpperCase().replace(/[^A-ZА-ЯЁ0-9]/g, "");
  return s ? s : null;
}

export function formatSku(prefix: string, n: number): string {
  return `${prefix}-${String(n).padStart(SKU_DIGITS, "0")}`;
}

/** Номер из артикула вида ПРЕФИКС-0001 (null — артикул в другом формате). */
export function parseSku(sku: string | null | undefined): { prefix: string; n: number } | null {
  const m = /^([A-ZА-ЯЁ0-9]{2,4})-(\d{1,9})$/.exec(sku ?? "");
  return m ? { prefix: m[1], n: Number(m[2]) } : null;
}

const VOWELS = new Set("АЕЁИОУЫЭЮЯAEIOUY");
const SKIP_FOR_PREFIX = new Set("ЬЪ");

/**
 * Предложить префикс по названию категории: «Хлеб» → ХЛ, «Кофе» → КФ, «Мясная гастрономия» → МГ.
 * Кандидаты по очереди: инициалы слов, первая буква + первая согласная, первые три буквы, с цифрой.
 */
export function suggestPrefix(name: string, taken: Iterable<string>): string {
  const busy = new Set([...taken].map((t) => t.toUpperCase()));
  busy.add(NO_CATEGORY_PREFIX);
  const words = name.toUpperCase().split(/[^A-ZА-ЯЁ0-9]+/).filter(Boolean).map((w) => [...w].filter((c) => !SKIP_FOR_PREFIX.has(c)).join("")).filter(Boolean);
  if (!words.length) words.push("КАТ");
  const first = words[0];
  const cands: string[] = [];
  const push = (c: string) => { if (c.length >= 2 && c.length <= 4 && !cands.includes(c)) cands.push(c); };
  if (words.length > 1) push(words.slice(0, 3).map((w) => w[0]).join(""));
  const consonants = [...first.slice(1)].filter((c) => !VOWELS.has(c));
  push(first[0] + consonants.slice(0, 1).join(""));
  push(first.slice(0, 3));
  push(first[0] + consonants.slice(0, 2).join(""));
  push(first.slice(0, 2));
  push(first.slice(0, 4));
  for (const c of cands) if (!busy.has(c)) return c;
  const base = (cands[0] ?? first.slice(0, 2)).slice(0, 3);
  for (let i = 1; i < 10; i++) if (!busy.has(`${base}${i}`)) return `${base}${i}`;
  for (let i = 10; i < 100; i++) if (!busy.has(`${base.slice(0, 2)}${i}`)) return `${base.slice(0, 2)}${i}`;
  throw new Error("Не удалось подобрать префикс артикула");
}

/** PLU для весов: только цифры (до 6 знаков). Старые цифровые артикулы становятся PLU. */
export function pluFromLegacy(sku: string | null | undefined): string | null {
  return sku && /^\d{1,6}$/.test(sku) ? sku : null;
}
