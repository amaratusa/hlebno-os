/**
 * Фискальный слой кассы: задания для ККТ, сборка запросов в формате АТОЛ (Драйвер ДТО 10, JSON-задания,
 * «Веб-сервер ККТ» API v2) и адаптеры: настоящий HTTP-адаптер и эмулятор для тестов и демо.
 * Модуль изоморфный: работает и в браузере кассы, и на сервере.
 */

export type FiscalMode = "emulator" | "browser" | "server";
export type TaxationType = "osn" | "usnIncome" | "usnIncomeOutcome" | "esn" | "patent";
export type VatType = "none" | "vat0" | "vat5" | "vat7" | "vat10" | "vat20" | "vat22";

export interface AtolSettings {
  /** emulator — без ККТ, чеки не фискальные; browser — касса сама отправляет задания на веб-сервер АТОЛ на этом ПК; server — сервер ХЛЕБНО OS в одной сети с ККТ. */
  mode: FiscalMode;
  baseUrl: string;
  taxationType: TaxationType;
  vat: VatType;
  ffd: "1.05" | "1.2";
  /** ИНН кассира (тег 1203), необязателен. */
  operatorInn: string;
  /** Печатать бумажный чек, если покупатель не отказался. */
  printPaper: boolean;
  /** Скидка выше этого процента требует подтверждения управляющего. */
  maxDiscountPercent: number;
  /** Сумма возврата, которую кассир может провести без подтверждения (0 — подтверждение всегда). */
  refundNoApprovalKop: number;
  /** Таймаут ожидания результата ККТ, мс. */
  timeoutMs: number;
  /** Час закрытия точки (МСК) — для подсказок «продать до закрытия». */
  closeHour: number;
  /** План выручки на день, коп. 0 — считать автоматически по прошлым неделям. */
  dailyTargetKop: number;
}

export const DEFAULT_ATOL_SETTINGS: AtolSettings = {
  mode: "emulator",
  baseUrl: "http://127.0.0.1:16732",
  taxationType: "usnIncome",
  vat: "none",
  ffd: "1.2",
  operatorInn: "",
  printPaper: true,
  maxDiscountPercent: 10,
  refundNoApprovalKop: 0,
  timeoutMs: 60_000,
  closeHour: 21,
  dailyTargetKop: 0,
};

export const TAXATION_LABELS: Record<TaxationType, string> = {
  osn: "ОСН", usnIncome: "УСН «Доходы»", usnIncomeOutcome: "УСН «Доходы минус расходы»", esn: "ЕСХН", patent: "Патент",
};
export const VAT_LABELS: Record<VatType, string> = {
  none: "Без НДС", vat0: "НДС 0%", vat5: "НДС 5%", vat7: "НДС 7%", vat10: "НДС 10%", vat20: "НДС 20%", vat22: "НДС 22%",
};
export const FISCAL_MODE_LABELS: Record<FiscalMode, string> = {
  emulator: "Эмулятор (без ККТ, чеки не фискальные)",
  browser: "ККТ АТОЛ на кассовом ПК (через веб-сервер АТОЛ)",
  server: "ККТ АТОЛ в сети сервера",
};

export interface FiscalOperator { name: string; inn?: string | null }

/** Признак способа расчёта (тег 1214): значения АТОЛ и номера по ФФД. */
export type PayMethod = "fullPrepayment" | "prepayment" | "advance" | "fullPayment";
/** Признак предмета расчёта (тег 1212). */
export type PayObject = "commodity" | "service" | "payment";

export const TAG_1214: Record<PayMethod | "partialPayment" | "credit" | "creditPayment", number> = {
  fullPrepayment: 1, prepayment: 2, advance: 3, fullPayment: 4, partialPayment: 5, credit: 6, creditPayment: 7,
};
export const TAG_1212: Record<PayObject, number> = { commodity: 1, service: 4, payment: 10 };
/** Тип оплаты (тег 1215-группа ФФД): «предварительная оплата (аванс)» = зачёт предоплаты. */
export const TAG_PAYMENT_TYPE: Record<"cash" | "electronically" | "prepayment", number> = { cash: 0, electronically: 1, prepayment: 2 };

export interface FiscalReceiptLine {
  name: string; priceKop: number; qtyMilli: number; amountKop: number; isWeighted: boolean;
  /** Способ расчёта позиции; по умолчанию «полный расчёт». */
  paymentMethod?: PayMethod;
  /** Предмет расчёта; по умолчанию «товар». */
  paymentObject?: PayObject;
}

export interface FiscalReceipt {
  lines: FiscalReceiptLine[];
  totalKop: number;
  cashKop: number;
  cardKop: number;
  /** Наличные, полученные от покупателя (ККТ напечатает сдачу). */
  tenderedKop: number;
  customerContact?: string | null;
  electronicOnly?: boolean;
  /** Зачтено ранее принятой предоплаты (оплата типом «предварительная оплата (аванс)»). Входит в totalKop. */
  prepaidOffsetKop?: number;
}

export type FiscalTask =
  | { id: string; kind: "sell" | "sellReturn"; operator: FiscalOperator; receipt: FiscalReceipt }
  | { id: string; kind: "openShift" | "closeShift" | "reportX"; operator: FiscalOperator }
  | { id: string; kind: "cashIn" | "cashOut"; operator: FiscalOperator; amountKop: number }
  | { id: string; kind: "deviceStatus" };

export interface FiscalResult {
  docNumber: number | null;
  sign: string | null;
  receiptNumber: number | null;
  shiftNumber: number | null;
  fnNumber: string | null;
  regNumber: string | null;
  at: string | null;
  fnsUrl: string | null;
  emulated: boolean;
  /** Ответ устройства для журнала (без персональных данных). */
  info?: Record<string, unknown>;
}

export class FiscalError extends Error {
  constructor(message: string, public code?: number | string) {
    super(message);
  }
}

export interface FiscalAdapter {
  readonly mode: FiscalMode;
  execute(task: FiscalTask): Promise<FiscalResult>;
}

export function newId(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  const b = new Uint8Array(16);
  if (c?.getRandomValues) c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const rub = (kop: number) => Math.round(kop) / 100;
const qty = (milli: number) => Math.round(milli) / 1000;

/** JSON-задание АТОЛ (поле request[0] запроса POST /api/v2/requests). */
export function buildAtolRequest(task: FiscalTask, s: AtolSettings): Record<string, unknown> {
  if (task.kind === "deviceStatus") return { type: "getDeviceStatus" };
  const operator: Record<string, string> = { name: task.operator.name.slice(0, 64) };
  const inn = task.operator.inn || s.operatorInn;
  if (inn) operator.vatin = inn;
  if (task.kind === "openShift" || task.kind === "closeShift") return { type: task.kind, operator };
  if (task.kind === "reportX") return { type: "reportX", operator };
  if (task.kind === "cashIn" || task.kind === "cashOut") return { type: task.kind, operator, cashSum: rub(task.amountKop) };
  const r = (task as Extract<FiscalTask, { receipt: FiscalReceipt }>).receipt;
  const items = r.lines.map((l) => ({
    type: "position",
    name: l.name.slice(0, 128),
    price: rub(l.priceKop),
    quantity: qty(l.qtyMilli),
    amount: rub(l.amountKop),
    tax: { type: s.vat },
    paymentMethod: l.paymentMethod ?? "fullPayment",
    paymentObject: l.paymentObject ?? "commodity",
    measurementUnit: s.ffd === "1.2" ? (l.isWeighted ? "kilogram" : "piece") : l.isWeighted ? "кг" : "шт",
  }));
  const payments: { type: string; sum: number }[] = [];
  if (r.cashKop > 0) payments.push({ type: "cash", sum: rub(Math.max(r.cashKop, r.tenderedKop)) });
  if (r.cardKop > 0) payments.push({ type: "electronically", sum: rub(r.cardKop) });
  if ((r.prepaidOffsetKop ?? 0) > 0) payments.push({ type: "prepayment", sum: rub(r.prepaidOffsetKop!) });
  const req: Record<string, unknown> = {
    type: task.kind,
    taxationType: s.taxationType,
    electronically: !!(r.electronicOnly && r.customerContact) || !s.printPaper,
    ignoreNonFiscalPrintErrors: true,
    operator,
    items,
    payments,
    total: rub(r.totalKop),
  };
  if (r.customerContact) req.clientInfo = { emailOrPhone: r.customerContact };
  return req;
}

interface AtolResultItem {
  status?: string;
  errorCode?: number;
  errorDescription?: string;
  result?: { fiscalParams?: Record<string, unknown>; [k: string]: unknown } | null;
}

/** Разбор ответа GET /api/v2/requests/{uuid}. null — задание ещё выполняется. */
export function parseAtolResponse(body: unknown): FiscalResult | null {
  const results = (body as { results?: AtolResultItem[] })?.results;
  const r = results?.[0];
  if (!r) return null;
  const st = r.status ?? "";
  if (st === "error") throw new FiscalError(r.errorDescription || `Ошибка ККТ ${r.errorCode ?? ""}`.trim(), r.errorCode);
  if (st === "interrupted" || st === "blocked") throw new FiscalError(r.errorDescription || "Задание прервано ККТ — проверьте кассу и повторите", st);
  if (st !== "ready") return null;
  const fp = (r.result?.fiscalParams ?? {}) as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : null);
  const str = (v: unknown) => (typeof v === "string" && v ? v : typeof v === "number" ? String(v) : null);
  return {
    docNumber: num(fp.fiscalDocumentNumber),
    sign: str(fp.fiscalDocumentSign),
    receiptNumber: num(fp.fiscalReceiptNumber),
    shiftNumber: num(fp.shiftNumber),
    fnNumber: str(fp.fnNumber),
    regNumber: str(fp.registrationNumber),
    at: str(fp.fiscalDocumentDateTime),
    fnsUrl: str(fp.fnsUrl),
    emulated: false,
    info: r.result ? { keys: Object.keys(r.result) } : undefined,
  };
}

/** Настоящая ККТ АТОЛ через «Веб-сервер ККТ» (входит в Драйвер ДТО 10, порт по умолчанию 16732). */
export class AtolWebServerAdapter implements FiscalAdapter {
  readonly mode: FiscalMode;
  constructor(private s: AtolSettings, private fetchImpl: typeof fetch = (...a) => fetch(...a), mode: FiscalMode = "browser", private pollMs = 500) {
    this.mode = mode;
  }

  async execute(task: FiscalTask): Promise<FiscalResult> {
    const base = this.s.baseUrl.replace(/\/$/, "");
    let res: Response;
    try {
      res = await this.fetchImpl(`${base}/api/v2/requests`, {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ uuid: task.id, request: [buildAtolRequest(task, this.s)] }),
      });
    } catch {
      throw new FiscalError("Нет связи с веб-сервером АТОЛ. Проверьте, что Драйвер ДТО 10 запущен и касса включена", "offline");
    }
    // 409 — задание с этим uuid уже в очереди (повторная отправка): просто ждём результат.
    if (!res.ok && res.status !== 409) throw new FiscalError(`Веб-сервер АТОЛ отклонил задание: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`, res.status);
    const until = Date.now() + this.s.timeoutMs;
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, this.pollMs));
      let body: unknown;
      try {
        const g = await this.fetchImpl(`${base}/api/v2/requests/${encodeURIComponent(task.id)}`);
        if (!g.ok) continue;
        body = await g.json();
      } catch {
        continue;
      }
      const parsed = parseAtolResponse(body);
      if (parsed) return parsed;
    }
    throw new FiscalError("ККТ не ответила вовремя. Проверьте бумагу и связь, затем повторите — дубля не будет", "timeout");
  }
}

/** Простой детерминированный хэш строки (для фиктивного ФП в эмуляторе). */
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

export const EMULATOR_FN = "9999078900000001";
export const EMULATOR_REG = "0000000000000000";

/**
 * Эмулятор ККТ: ведёт номера документов и смен, возвращает правдоподобные реквизиты.
 * Номер ФД берётся из nextDocNumber (на сервере — счётчик в БД), смену можно задать снаружи.
 */
export class EmulatorAdapter implements FiscalAdapter {
  readonly mode: FiscalMode = "emulator";
  private doc = 0;
  private receipt = 0;
  constructor(private opts: { nextDocNumber?: () => Promise<number>; shiftNumber?: () => Promise<number | null> | number | null; fail?: (t: FiscalTask) => string | null; now?: () => Date } = {}) {}

  async execute(task: FiscalTask): Promise<FiscalResult> {
    const err = this.opts.fail?.(task);
    if (err) throw new FiscalError(err, "emulated");
    const docNumber = this.opts.nextDocNumber ? await this.opts.nextDocNumber() : ++this.doc;
    const shiftNumber = (await this.opts.shiftNumber?.()) ?? null;
    const now = this.opts.now?.() ?? new Date();
    const isReceipt = task.kind === "sell" || task.kind === "sellReturn";
    if (task.kind === "openShift") this.receipt = 0;
    return {
      docNumber,
      sign: String(hash(`${task.id}:${docNumber}`) % 10_000_000_000).padStart(10, "0"),
      receiptNumber: isReceipt ? ++this.receipt : null,
      shiftNumber,
      fnNumber: EMULATOR_FN,
      regNumber: EMULATOR_REG,
      at: now.toISOString(),
      fnsUrl: "www.nalog.gov.ru",
      emulated: true,
      info: isReceipt ? { tags: receiptTags(task as Extract<FiscalTask, { receipt: FiscalReceipt }>) } : undefined,
    };
  }
}

/** Строка QR-кода чека по формату ФНС: t=…&s=…&fn=…&i=…&fp=…&n=1 (1 — приход, 2 — возврат прихода). */
export function receiptQrString(r: { at: string | Date; totalKop: number; fnNumber: string; docNumber: number; sign: string; refund?: boolean }): string {
  const d = new Date(r.at);
  const msk = new Date(d.getTime() + 3 * 3600_000);
  const p = (n: number) => String(n).padStart(2, "0");
  const t = `${msk.getUTCFullYear()}${p(msk.getUTCMonth() + 1)}${p(msk.getUTCDate())}T${p(msk.getUTCHours())}${p(msk.getUTCMinutes())}`;
  return `t=${t}&s=${(r.totalKop / 100).toFixed(2)}&fn=${r.fnNumber}&i=${r.docNumber}&fp=${r.sign}&n=${r.refund ? 2 : 1}`;
}

export function parseAtolSettings(raw: unknown): AtolSettings {
  const o = (raw && typeof raw === "object" ? raw : {}) as Partial<AtolSettings>;
  const s = { ...DEFAULT_ATOL_SETTINGS, ...o };
  if (!["emulator", "browser", "server"].includes(s.mode)) s.mode = "emulator";
  return s;
}

/** Реквизиты чека, которые уйдут в ККТ: способ расчёта (1214), предмет расчёта (1212) по позициям и типы оплат. Для журнала и проверки. */
export function receiptTags(task: Extract<FiscalTask, { receipt: FiscalReceipt }>) {
  const r = task.receipt;
  return {
    receiptType: task.kind === "sell" ? "приход" : "возврат прихода",
    items: r.lines.map((l) => ({ tag1214: TAG_1214[l.paymentMethod ?? "fullPayment"], tag1212: TAG_1212[l.paymentObject ?? "commodity"] })),
    payments: [
      ...(r.cashKop > 0 ? [{ type: "cash", code: TAG_PAYMENT_TYPE.cash, sumKop: r.cashKop }] : []),
      ...(r.cardKop > 0 ? [{ type: "electronically", code: TAG_PAYMENT_TYPE.electronically, sumKop: r.cardKop }] : []),
      ...((r.prepaidOffsetKop ?? 0) > 0 ? [{ type: "prepayment", code: TAG_PAYMENT_TYPE.prepayment, sumKop: r.prepaidOffsetKop! }] : []),
    ],
  };
}
