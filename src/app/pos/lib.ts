"use client";

import { api } from "@/lib/api-client";
import { AtolWebServerAdapter, DEFAULT_ATOL_SETTINGS, FiscalError, type AtolSettings, type FiscalResult, type FiscalTask } from "@/lib/pos/fiscal";

export interface PosProduct { id: string; name: string; sku: string | null; barcode: string | null; groupId: string | null; priceKop: number; unit: string; isWeighted: boolean; color: string | null; imageId: string | null }
export interface PosGroup { id: string; name: string }
export interface Cashier { id: string; name: string; role: string; canApprove: boolean }
export interface ShiftTotals {
  salesCount: number; salesKop: number; salesCashKop: number; salesCardKop: number; discountKop: number; refundsCount: number; refundsKop: number;
  refundsCashKop: number; refundsCardKop: number; cashInKop: number; cashOutKop: number; netKop: number; expectedCashKop: number; pendingCount: number; cancelledCount: number; averageKop: number;
}
export interface Shift {
  id: string; number: number; status: "OPEN" | "CLOSED"; openedAt: string; closedAt: string | null; openingCashKop: number; countedCashKop: number | null;
  openFiscalStatus: string; closeFiscalStatus: string | null; fiscalShiftNumber: number | null; fiscalError: string | null; totals: ShiftTotals; expired: boolean;
  openedBy: { name: string }; closedBy: { name: string } | null; zReport: (ShiftTotals & { countedCashKop: number | null; diffKop: number | null }) | null;
  cashOps: { id: string; type: "CASH_IN" | "CASH_OUT"; amountKop: number; reason: string | null; createdAt: string; fiscalStatus: string }[];
}
export interface ReceiptLine { id: string; productId: string | null; name: string; isWeighted: boolean; unit: string; qtyMilli: number; priceKop: number; discountKop: number; amountKop: number; refundedQtyMilli: number }
export interface Receipt {
  id: string; clientId: string; number: number; shiftId: string; shiftNumber?: number; type: "SALE" | "REFUND"; status: "PENDING" | "FISCALIZED" | "FAILED" | "CANCELLED";
  soldAt: string; subtotalKop: number; discountKop: number; totalKop: number; cashKop: number; cardKop: number; tenderedKop: number; changeKop: number;
  customerContact: string | null; fiscalMode: string; fiscalDocNumber: number | null; fiscalSign: string | null; fiscalReceiptNumber: number | null; fnNumber: string | null;
  fiscalAt: string | null; fiscalError: string | null; cancelReason: string | null; offline: boolean; refundOfId: string | null;
  cashier: { name: string }; approvedBy: { name: string } | null; lines: ReceiptLine[]; refunds: { id: string; status: string; totalKop: number }[];
}
export interface PosSettings { mode: AtolSettings["mode"]; baseUrl: string | null; maxDiscountPercent: number; printPaper: boolean; timeoutMs: number; taxationType: AtolSettings["taxationType"]; vat: AtolSettings["vat"]; ffd: AtolSettings["ffd"]; operatorInn: string; refundNoApprovalKop: number }
export interface Boot {
  outlets: { id: string; name: string }[]; outletId: string | null; shift: Shift | null; cashiers: Cashier[];
  catalog: { groups: PosGroup[]; products: PosProduct[]; loadedAt: string };
  cashier: { id: string; name: string; canApprove: boolean; hasPin: boolean };
  sessionUser: { id: string; name: string; canManageUsers: boolean; canSettings: boolean };
  settings: PosSettings; demo: boolean;
}

export interface CartLine { key: string; product: PosProduct; qtyMilli: number }

export const BOOT_CACHE = "hos_pos_boot";
export const OUTLET_KEY = "hos_pos_outlet";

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

// ── Экран покупателя: тот же браузер, второе окно на втором мониторе ──
export const DISPLAY_CHANNEL = "hos-pos-display";
export type DisplayMsg =
  | { type: "cart"; lines: { name: string; qty: string; amountKop: number }[]; subtotalKop: number; discountKop: number; totalKop: number }
  | { type: "paid"; totalKop: number; changeKop: number; qr: string | null; emulated: boolean }
  | { type: "idle"; outlet: string | null };

export function displayChannel(): BroadcastChannel | null {
  return typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(DISPLAY_CHANNEL) : null;
}
