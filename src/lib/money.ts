/**
 * Денежные суммы в системе — целые копейки (number в приложении, BigInt в БД).
 * Number безопасен до 9e15 копеек (≈ 90 трлн ₽), арифметика целочисленная.
 */

export type Kopecks = number;

const MAX_SAFE_KOP = Number.MAX_SAFE_INTEGER;

/** Преобразовать BigInt/число из БД в копейки. */
export function toKop(value: bigint | number | null | undefined): Kopecks {
  if (value === null || value === undefined) return 0;
  const n = typeof value === "bigint" ? Number(value) : value;
  if (!Number.isSafeInteger(n)) throw new Error("Сумма вне допустимого диапазона");
  return n;
}

export function toKopOrNull(value: bigint | number | null | undefined): Kopecks | null {
  if (value === null || value === undefined) return null;
  return toKop(value);
}

/**
 * Разобрать ввод пользователя в копейки без операций с плавающей точкой.
 * Принимает «3 000 000», «1500,5», «-249.90», «2 400 ₽».
 */
export function parseRubles(input: string | number): Kopecks | null {
  if (typeof input === "number") {
    if (!Number.isFinite(input)) return null;
    input = input.toString();
  }
  const s = input
    .replace(/[\s\u00a0\u202f]/g, "")
    .replace(/₽|руб\.?|р\.?$/gi, "")
    .replace(",", ".");
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) return null;
  const negative = s.startsWith("-");
  const [intPart, frac = ""] = s.replace("-", "").split(".");
  const kop = Number(intPart) * 100 + Number(frac.padEnd(2, "0"));
  if (!Number.isSafeInteger(kop) || kop > MAX_SAFE_KOP) return null;
  return negative ? -kop : kop;
}

const intFormatter = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 });

/** «3 000 000 ₽», «1 500,50 ₽». */
export function formatRub(kop: Kopecks | null | undefined, opts: { sign?: boolean; noSymbol?: boolean } = {}): string {
  if (kop === null || kop === undefined) return "—";
  const negative = kop < 0;
  const abs = Math.abs(kop);
  const rub = Math.trunc(abs / 100);
  const cents = abs % 100;
  let out = intFormatter.format(rub);
  if (cents !== 0) out += "," + String(cents).padStart(2, "0");
  if (!opts.noSymbol) out += "\u00a0₽";
  if (negative) out = "−" + out;
  else if (opts.sign && kop > 0) out = "+" + out;
  return out;
}

/** Значение для поля ввода: «1500,5» → «1500,50». */
export function kopToInput(kop: Kopecks | null | undefined): string {
  if (kop === null || kop === undefined) return "";
  const negative = kop < 0;
  const abs = Math.abs(kop);
  const rub = Math.trunc(abs / 100);
  const cents = abs % 100;
  return (negative ? "-" : "") + rub + (cents ? "," + String(cents).padStart(2, "0") : "");
}

/** Сумма массива копеек. */
export function sumKop(values: Kopecks[]): Kopecks {
  let total = 0;
  for (const v of values) total += v;
  if (!Number.isSafeInteger(total)) throw new Error("Переполнение суммы");
  return total;
}

/** Доля в процентах с одной цифрой после запятой; null при нулевой базе. */
export function percent(part: number, whole: number): number | null {
  if (!whole) return null;
  return Math.round((part / whole) * 1000) / 10;
}

/** Доли в базисных пунктах (10000 = 100%). */
export function formatBp(bp: number | null | undefined): string {
  if (bp === null || bp === undefined) return "не определена";
  return (bp / 100).toLocaleString("ru-RU", { maximumFractionDigits: 2 }) + "\u00a0%";
}
