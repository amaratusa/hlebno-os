"use client";

import { api } from "@/lib/api-client";
import { DISPLAY_CHANNEL, DISPLAY_STATE_KEY, TERMINAL_KEY, type DisplayMsg } from "@/lib/pos/display";
import type { PosNav } from "@/lib/pos/terminal";
import type { PaymentView, PosPayments } from "@/lib/pos/payments";
import { lineNameWith, selectedOptions, unitPriceWith, type ModGroup, type ModOption } from "@/lib/pos/modifiers";
import { AtolWebServerAdapter, DEFAULT_ATOL_SETTINGS, FiscalError, type AtolSettings, type FiscalResult, type FiscalTask } from "@/lib/pos/fiscal";

export { DISPLAY_CHANNEL, DISPLAY_STATE_KEY, TERMINAL_KEY, type DisplayMsg };

export interface PosModOption { id: string; name: string; priceDeltaKop: number; isDefault: boolean }
export interface PosModGroup { id: string; name: string; required: boolean; min: number; max: number; options: PosModOption[] }
export interface PosProduct { id: string; name: string; sku: string | null; pluCode?: string | null; barcode: string | null; groupId: string | null; priceKop: number; unit: string; isWeighted: boolean; color: string | null; imageId: string | null; modifierGroups?: PosModGroup[]; expiry?: { until: string; daysLeft: number; units: number } | null; stock?: { onHandMilli: number; unit: string; minQtyMilli: number | null } | null }
export interface PosGroup { id: string; name: string }
export interface Cashier { id: string; name: string; role: string; canApprove: boolean }
export interface ShiftTotals {
  salesCount: number; salesKop: number; salesCashKop: number; salesCardKop: number; discountKop: number; refundsCount: number; refundsKop: number;
  refundsCashKop: number; refundsCardKop: number;
  /** Из безналичных (salesCardKop = карта + СБП): сколько по СБП. Нет в Z-отчётах до появления СБП. */
  salesSbpKop?: number; refundsSbpKop?: number; cashInKop: number; cashOutKop: number; netKop: number; expectedCashKop: number; pendingCount: number; cancelledCount: number; averageKop: number;
  /** Предоплаты по заказам (аванс, не выручка). Нет в Z-отчётах, закрытых до появления предоплат. */
  prepaymentsCount?: number; prepaymentsKop?: number; prepaymentsCashKop?: number; prepaymentsCardKop?: number; prepaymentsSbpKop?: number;
  prepayRefundsCount?: number; prepayRefundsKop?: number; prepayRefundsCashKop?: number; prepayRefundsCardKop?: number; prepayRefundsSbpKop?: number; settlementsCount?: number; prepaidOffsetKop?: number;
}
export interface ConsumptionRow { itemId: string; name: string; unit: string; qtyMilli: number; costKop: number | null }
export interface Shift {
  id: string; number: number; status: "OPEN" | "CLOSED"; openedAt: string; closedAt: string | null; openingCashKop: number; countedCashKop: number | null;
  openFiscalStatus: string; closeFiscalStatus: string | null; fiscalShiftNumber: number | null; fiscalError: string | null; totals: ShiftTotals; expired: boolean;
  /** Расход сырья по продажам «по техкарте» за смену (за вычетом возвратов). */
  consumption?: ConsumptionRow[];
  openedBy: { name: string }; closedBy: { name: string } | null; zReport: (ShiftTotals & { countedCashKop: number | null; diffKop: number | null; consumption?: ConsumptionRow[] }) | null;
  cashOps: { id: string; type: "CASH_IN" | "CASH_OUT"; amountKop: number; reason: string | null; createdAt: string; fiscalStatus: string }[];
}
export interface ReceiptLine { id: string; productId: string | null; modifiers?: { id: string; name: string; groupName: string; priceDeltaKop: number }[]; name: string; isWeighted: boolean; unit: string; qtyMilli: number; priceKop: number; discountKop: number; amountKop: number; refundedQtyMilli: number }
export interface Receipt {
  id: string; clientId: string; number: number; shiftId: string; shiftNumber?: number; type: "SALE" | "REFUND"; payKind?: "SALE" | "PREPAYMENT" | "SETTLEMENT" | "PREPAY_REFUND"; orderNumber?: number | null; prepaidOffsetKop?: number; prepayMethod?: string | null; status: "PENDING" | "FISCALIZED" | "FAILED" | "CANCELLED";
  soldAt: string; subtotalKop: number; discountKop: number; totalKop: number; cashKop: number; cardKop: number; sbpKop?: number; cardRrn?: string | null; tenderedKop: number; changeKop: number;
  /** Платежи терминала и СБП этого чека (оплаты и возвраты). */
  payments?: (PaymentView & { parentId?: string | null })[];
  customerContact: string | null; fiscalMode: string; fiscalDocNumber: number | null; fiscalSign: string | null; fiscalReceiptNumber: number | null; fnNumber: string | null;
  fiscalAt: string | null; fiscalError: string | null; cancelReason: string | null; offline: boolean; refundOfId: string | null;
  cashier: { name: string }; approvedBy: { name: string } | null; lines: ReceiptLine[]; refunds: { id: string; status: string; totalKop: number }[];
}
export interface PosSettings { mode: AtolSettings["mode"]; baseUrl: string | null; maxDiscountPercent: number; printPaper: boolean; timeoutMs: number; taxationType: AtolSettings["taxationType"]; vat: AtolSettings["vat"]; ffd: AtolSettings["ffd"]; operatorInn: string; refundNoApprovalKop: number }
/**
 * Почему касса закрыта экраном «Кто за кассой?» и что может сделать текущий пользователь (GET /pos/bootstrap, QA11-BUG-2).
 * no_cashiers_with_pin — ни у кого на точке нет PIN; pick_cashier — выбрать кассира и ввести PIN.
 */
export interface PosGate { code: "no_cashiers_with_pin" | "pick_cashier"; selfCanCashier: boolean; selfHasPin: boolean; canSetOwnPin: boolean; canAssignPins: boolean }
export interface Boot {
  outlets: { id: string; name: string }[]; outletId: string | null; shift: Shift | null; cashiers: Cashier[];
  catalog: { groups: PosGroup[]; products: PosProduct[]; loadedAt: string };
  cashier: { id: string; name: string; canApprove: boolean; hasPin: boolean };
  sessionUser: { id: string; name: string; canManageUsers: boolean; canSettings: boolean };
  settings: PosSettings; demo: boolean;
  /** Кассир вошёл по PIN в этой сессии терминала. Без этого касса показывает экран входа. */
  cashierAuthenticated: boolean;
  /** Экран входа на кассу: null, если кассир уже вошёл. Нет у старого кэша — тогда считаем по списку кассиров. */
  gate?: PosGate | null;
  /** Этот браузер — касса точки (вход с экрана «Добро пожаловать»). */
  terminal: { id: string; name: string; idleLockMin: number; pinSession: boolean } | null;
  /** Можно отмечать браузеры как кассы точек (settings.manage). */
  canTerminals: boolean;
  nav: PosNav;
  /** Как на этой точке работают карта и СБП. Нет у старого кэша. */
  payments?: PosPayments | null;
}

/** Чек кассы на время смены кассира на кассе точки (sessionStorage): следующий кассир продолжит. */
export const TERMINAL_CART_KEY = "hos_pos_terminal_cart";

/** Строка чека: выбранные модификаторы (modIds) делают строку отдельной от такого же товара без них или с другими. */
export interface CartLine { key: string; product: PosProduct; qtyMilli: number; modIds?: string[] }

/** Группы модификаторов товара в формате общего расчёта (цена, название, проверка). */
export function modGroupsOf(p: PosProduct): ModGroup[] {
  return (p.modifierGroups ?? []).map((g) => ({ id: g.id, name: g.name, required: g.min > 0, minSelect: g.min, maxSelect: g.max, options: g.options.map((o) => ({ id: o.id, name: o.name, priceDeltaKop: o.priceDeltaKop, isDefault: o.isDefault })) }));
}
export const lineOptions = (l: CartLine): ModOption[] => selectedOptions(modGroupsOf(l.product), l.modIds ?? []);
/** Цена единицы с надбавками модификаторов. */
export const lineUnitPrice = (l: CartLine) => unitPriceWith(l.product.priceKop, lineOptions(l));
/** Название строки в чеке: товар и выбранные добавки. */
export const lineTitle = (l: CartLine) => lineNameWith(l.product.name, lineOptions(l));

export const BOOT_CACHE = "hos_pos_boot";
export const OUTLET_KEY = "hos_pos_outlet";
/** Простой простой: после этого касса снова просит PIN. Перезагрузка страницы сессию не сбрасывает. */
export const CASHIER_IDLE_MS = 20 * 60 * 1000;

/** Ошибка сети или временная недоступность сервера: чек можно отложить в очередь. */
export function isNetworkError(e: unknown): boolean {
  if (e instanceof TypeError || e instanceof SyntaxError) return true;
  const s = (e as { status?: number })?.status;
  return typeof s === "number" && (s === 0 || s >= 500);
}

export function fullSettings(s: PosSettings): AtolSettings {
  return { ...DEFAULT_ATOL_SETTINGS, ...s, baseUrl: s.baseUrl ?? DEFAULT_ATOL_SETTINGS.baseUrl };
}

/** Выполнить задание на ККТ этого ПК (режим browser). */
export async function runOnKkt(task: FiscalTask, s: PosSettings): Promise<FiscalResult> {
  return new AtolWebServerAdapter(fullSettings(s), (...a) => fetch(...a), "browser").execute(task);
}

/** Выполнить задание и сообщить результат серверу. Возвращает текст ошибки или null. */
export async function runAndAck(task: FiscalTask | null | undefined, s: PosSettings, kind: "receipt" | "shift-open" | "shift-close" | "cash" | null, id: string | null): Promise<string | null> {
  if (!task) return null;
  try {
    const result = await runOnKkt(task, s);
    if (kind && id) await api("POST", `/pos/fiscal/${kind}/${id}`, { ok: true, result: { ...result, info: undefined } });
    return null;
  } catch (e) {
    const msg = e instanceof FiscalError || e instanceof Error ? e.message : "Ошибка ККТ";
    if (kind && id) await api("POST", `/pos/fiscal/${kind}/${id}`, { ok: false, error: msg }).catch(() => undefined);
    return msg;
  }
}

export const qtyLabel = (qtyMilli: number, weighted: boolean, unit = "шт") =>
  weighted ? `${(qtyMilli / 1000).toLocaleString("ru-RU", { minimumFractionDigits: 3, maximumFractionDigits: 3 })} кг` : `${qtyMilli / 1000} ${unit}`;

// ── Экран покупателя ──
// Быстрый путь: BroadcastChannel + localStorage (тот же браузер). Надёжный путь: сервер (опрос 1.5 с).
export function displayChannel(): BroadcastChannel | null {
  return typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(DISPLAY_CHANNEL) : null;
}

export function getTerminalKey(): string {
  if (typeof window === "undefined") return "";
  let k = window.localStorage.getItem(TERMINAL_KEY);
  if (!k || !/^[\w-]{8,64}$/.test(k)) {
    k = crypto.randomUUID();
    window.localStorage.setItem(TERMINAL_KEY, k);
  }
  return k;
}

export function cacheDisplayState(outletId: string, state: DisplayMsg) {
  try { window.localStorage.setItem(DISPLAY_STATE_KEY, JSON.stringify({ outletId, state, at: Date.now() })); } catch { /* квота */ }
}

export function readCachedDisplay(outletId?: string | null): DisplayMsg | null {
  try {
    const raw = window.localStorage.getItem(DISPLAY_STATE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { outletId?: string; state?: DisplayMsg; at?: number };
    if (outletId && v.outletId && v.outletId !== outletId) return null;
    if (v.at && Date.now() - v.at > 24 * 3600_000) return null;
    return v.state ?? null;
  } catch { return null; }
}
