import { amountCell, norm, parseDateCell, type Cell } from "./import-parse";

/**
 * Разбор отчёта о продажах из кассы (CSV/XLSX): строки — позиции чеков.
 * Обязательные колонки: «Дата» и «Сумма». Строки с одним номером чека и датой объединяются в чек.
 * Если номера чека нет, каждая строка — отдельная продажа (сводный отчёт по товарам за день).
 */
const SYN: Record<string, string[]> = {
  date: ["дата", "дата продажи", "дата и время", "date", "открыт", "время открытия"],
  time: ["время", "time", "час"],
  receipt: ["чек", "номер чека", "№ чека", "receipt", "номер документа", "заказ"],
  name: ["товар", "наименование", "блюдо", "номенклатура", "позиция", "product", "item"],
  category: ["категория", "группа", "группа блюда", "category"],
  qty: ["количество", "кол-во", "кол", "qty", "quantity"],
  amount: ["сумма", "сумма со скидкой", "итого", "выручка", "amount", "total"],
  discount: ["скидка", "сумма скидки", "discount"],
  payment: ["оплата", "тип оплаты", "способ оплаты", "вид оплаты", "payment"],
  returnFlag: ["возврат", "тип операции", "операция", "return"],
  cost: ["себестоимость", "cost"],
};

export interface SaleImportLine { name: string; category: string | null; qtyMilli: number; amountKop: number; costKop: number | null }
export interface SaleImportRow {
  receiptNo: string | null;
  soldAt: string; // ISO (МСК)
  totalKop: number;
  discountKop: number;
  paymentMethod: "CASH" | "CARD" | "SBP" | "ONLINE" | "MIXED" | "OTHER";
  isReturn: boolean;
  lines: SaleImportLine[];
}

export function detectSalesColumns(header: Cell[]) {
  const map: Record<string, number> = {};
  header.forEach((h, idx) => {
    const n = norm(h);
    for (const [key, syn] of Object.entries(SYN)) if (map[key] === undefined && syn.some((s) => n === s || n.startsWith(s + " "))) map[key] = idx;
  });
  return map;
}

export function paymentOf(v: Cell): SaleImportRow["paymentMethod"] {
  const s = norm(v);
  if (!s) return "OTHER";
  if (/нал(?!.*безнал)|cash/.test(s) && !/безнал/.test(s)) return "CASH";
  if (/карт|безнал|card|эквайр/.test(s)) return "CARD";
  if (/сбп|sbp|быстр.*плат/.test(s)) return "SBP";
  if (/онлайн|сайт|online|qr/.test(s)) return "ONLINE";
  if (/смеш|mixed|комб/.test(s)) return "MIXED";
  return "OTHER";
}

function timeOf(v: Cell): string | null {
  if (v instanceof Date) return v.toISOString().slice(11, 16);
  if (typeof v === "number" && v >= 0 && v < 1) {
    const m = Math.round(v * 24 * 60);
    return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  }
  const m = String(v ?? "").match(/(\d{1,2}):(\d{2})/);
  return m ? `${m[1].padStart(2, "0")}:${m[2]}` : null;
}

function qtyOf(v: Cell): number | null {
  if (v === null || v === undefined || v === "") return 1000;
  const n = typeof v === "number" ? v : Number(String(v).replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(n) ? Math.round(Math.abs(n) * 1000) : null;
}

export function parseSalesTable(table: Cell[][]): { rows: SaleImportRow[]; errors: { line: number; message: string }[] } {
  const errors: { line: number; message: string }[] = [];
  let headerIdx = -1;
  let c: Record<string, number> = {};
  for (let i = 0; i < Math.min(table.length, 15); i++) {
    const d = detectSalesColumns(table[i]);
    if (d.date !== undefined && d.amount !== undefined) { headerIdx = i; c = d; break; }
  }
  if (headerIdx < 0) return { rows: [], errors: [{ line: 0, message: "Не найдена строка заголовков: нужны колонки «Дата» и «Сумма»" }] };
  const groups = new Map<string, SaleImportRow>();
  const order: string[] = [];
  for (let i = headerIdx + 1; i < table.length; i++) {
    const r = table[i];
    const line = i + 1;
    if (!r || r.every((x) => norm(x) === "")) continue;
    const date = parseDateCell(r[c.date]);
    if (!date) { errors.push({ line, message: "Не распознана дата" }); continue; }
    const time = (c.time !== undefined ? timeOf(r[c.time]) : null) ?? timeOf(r[c.date]) ?? "12:00";
    const amount = amountCell(r[c.amount]);
    if (amount === null) { errors.push({ line, message: "Не распознана сумма" }); continue; }
    const qty = c.qty !== undefined ? qtyOf(r[c.qty]) : 1000;
    if (qty === null) { errors.push({ line, message: "Не распознано количество" }); continue; }
    const ret = (c.returnFlag !== undefined && /возв|return|да|yes|1/.test(norm(r[c.returnFlag]))) || amount < 0;
    const receipt = c.receipt !== undefined ? String(r[c.receipt] ?? "").trim() || null : null;
    const soldAt = new Date(`${date}T${time}:00+03:00`).toISOString();
    const key = receipt ? `${date}|${receipt}|${ret}` : `row${i}`;
    let g = groups.get(key);
    if (!g) {
      g = { receiptNo: receipt, soldAt, totalKop: 0, discountKop: 0, paymentMethod: c.payment !== undefined ? paymentOf(r[c.payment]) : "OTHER", isReturn: ret, lines: [] };
      groups.set(key, g);
      order.push(key);
    }
    const abs = Math.abs(amount);
    g.totalKop += abs;
    g.discountKop += c.discount !== undefined ? Math.abs(amountCell(r[c.discount]) ?? 0) : 0;
    const name = c.name !== undefined ? String(r[c.name] ?? "").trim() : "";
    const cost = c.cost !== undefined ? amountCell(r[c.cost]) : null;
    g.lines.push({ name: name || "Без названия", category: c.category !== undefined ? String(r[c.category] ?? "").trim() || null : null, qtyMilli: qty, amountKop: abs, costKop: cost === null ? null : Math.abs(cost) });
  }
  return { rows: order.map((k) => groups.get(k)!), errors };
}
