import { parseRubles, type Kopecks } from "./money";

/** Разбор банковских выписок и таблиц операций (CSV / XLSX) — чистые функции без доступа к БД. */

export type Cell = string | number | Date | boolean | null | undefined;

export interface ParsedRow {
  line: number;
  date: string;
  kind: "INCOME" | "EXPENSE";
  amountKop: Kopecks;
  description: string;
  counterparty: string | null;
  categoryName: string | null;
}

export interface ParseResult {
  rows: ParsedRow[];
  errors: { line: number; message: string }[];
  columns: Record<string, number>;
}

/** CSV с автоопределением разделителя (; , или табуляция) и кавычками. */
export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, "");
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? "";
  const counts = { ";": firstLine.split(";").length, ",": firstLine.split(",").length, "\t": firstLine.split("\t").length };
  const delim = (Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? ";") as string;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (quoted) {
      if (ch === '"') {
        if (clean[i + 1] === '"') { field += '"'; i++; }
        else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === delim) { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && clean[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((c) => c.trim() !== "")) rows.push(row);
  return rows;
}

const SYNONYMS: Record<string, string[]> = {
  date: ["дата", "дата операции", "дата платежа", "date", "дата проводки"],
  amount: ["сумма", "amount", "сумма операции", "сумма, руб", "сумма руб"],
  income: ["приход", "поступление", "кредит", "зачисление", "income", "credit"],
  expense: ["расход", "списание", "дебет", "expense", "debit"],
  description: ["назначение", "назначение платежа", "описание", "комментарий", "description", "основание"],
  counterparty: ["контрагент", "получатель", "плательщик", "counterparty", "наименование контрагента"],
  category: ["категория", "статья", "category"],
  type: ["тип", "вид операции", "type"],
};

export function norm(s: Cell): string {
  return String(s ?? "").toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ").trim();
}

export function detectColumns(header: Cell[]): Record<string, number> {
  const map: Record<string, number> = {};
  header.forEach((h, idx) => {
    const n = norm(h);
    for (const [key, syn] of Object.entries(SYNONYMS)) {
      if (map[key] === undefined && syn.some((s) => n === s || n.startsWith(s + " ") || n.startsWith(s + ","))) map[key] = idx;
    }
  });
  return map;
}

export function parseDateCell(v: Cell): string | null {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0, 10);
  if (typeof v === "number" && v > 20000 && v < 80000) {
    // Серийная дата Excel
    const d = new Date(Date.UTC(1899, 11, 30) + v * 86400000);
    return d.toISOString().slice(0, 10);
  }
  const s = String(v ?? "").trim();
  let m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/);
  if (m) {
    const y = m[3].length === 2 ? "20" + m[3] : m[3];
    const out = `${y}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    return isValid(out) ? out : null;
  }
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return isValid(m[0]) ? m[0] : null;
  return null;
}

function isValid(s: string) {
  const d = new Date(s + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function amountCell(v: Cell): Kopecks | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return Math.round(v * 100);
  return parseRubles(String(v).replace(/[^\d,.\-\s\u00a0]/g, ""));
}

export function mapRows(table: Cell[][]): ParseResult {
  const errors: ParseResult["errors"] = [];
  let headerIdx = -1;
  let columns: Record<string, number> = {};
  for (let i = 0; i < Math.min(table.length, 15); i++) {
    const c = detectColumns(table[i]);
    if (c.date !== undefined && (c.amount !== undefined || c.income !== undefined || c.expense !== undefined)) {
      headerIdx = i;
      columns = c;
      break;
    }
  }
  if (headerIdx < 0) {
    return { rows: [], errors: [{ line: 0, message: "Не найдена строка заголовков: нужны колонки «Дата» и «Сумма» (или «Приход»/«Расход»)" }], columns };
  }
  const rows: ParsedRow[] = [];
  for (let i = headerIdx + 1; i < table.length; i++) {
    const r = table[i];
    const line = i + 1;
    if (!r || r.every((c) => norm(c) === "")) continue;
    const date = parseDateCell(r[columns.date]);
    if (!date) { errors.push({ line, message: "Не распознана дата" }); continue; }
    let kind: "INCOME" | "EXPENSE" | null = null;
    let amount: Kopecks | null = null;
    if (columns.income !== undefined || columns.expense !== undefined) {
      const inc = columns.income !== undefined ? amountCell(r[columns.income]) : null;
      const exp = columns.expense !== undefined ? amountCell(r[columns.expense]) : null;
      if (inc && inc !== 0) { kind = "INCOME"; amount = Math.abs(inc); }
      else if (exp && exp !== 0) { kind = "EXPENSE"; amount = Math.abs(exp); }
    }
    if (amount === null && columns.amount !== undefined) {
      const a = amountCell(r[columns.amount]);
      if (a !== null && a !== 0) {
        const t = columns.type !== undefined ? norm(r[columns.type]) : "";
        if (/расход|списан|дебет|expense/.test(t)) kind = "EXPENSE";
        else if (/приход|поступ|зачисл|кредит|income/.test(t)) kind = "INCOME";
        else kind = a < 0 ? "EXPENSE" : "INCOME";
        amount = Math.abs(a);
      }
    }
    if (amount === null || kind === null) { errors.push({ line, message: "Не распознана сумма" }); continue; }
    const description = String(r[columns.description] ?? "").trim() || "Операция из выписки";
    rows.push({
      line,
      date,
      kind,
      amountKop: amount,
      description: description.slice(0, 500),
      counterparty: columns.counterparty !== undefined ? String(r[columns.counterparty] ?? "").trim().slice(0, 200) || null : null,
      categoryName: columns.category !== undefined ? String(r[columns.category] ?? "").trim() || null : null,
    });
  }
  return { rows, errors, columns };
}
