"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  Banknote, ChevronDown, CloudOff, Cpu, KeyRound, LayoutDashboard, Loader2, Lock, LogOut, Menu, Minus, MonitorSmartphone, Percent, Plus,
  ClipboardList, ClipboardMinus, LayoutGrid, ListTodo, MessagesSquare, MonitorCheck, MonitorOff, Receipt as ReceiptIcon, RefreshCw, ScanBarcode, Search, Settings2, ShoppingBasket, Trash2, UserRound, Wifi, X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Pill } from "@/components/kit/page";
import { api, ApiError } from "@/lib/api-client";
import { formatDateTime } from "@/lib/dates";
import { formatRub } from "@/lib/money";
import { playNewOrderChime, unlockPosAudio } from "@/lib/pos/sound";
import { priceCart } from "@/lib/pos/calc";
import { modifiersLabel, selectionKey } from "@/lib/pos/modifiers";
import { EmulatorScale, SerialScaleStub } from "@/lib/pos/devices";
import type { DisplayPay } from "@/lib/pos/display";
import { makePayApi } from "./pay-api";
import { newId, receiptQrString, type FiscalResult } from "@/lib/pos/fiscal";
import { OfflineQueue } from "@/lib/pos/offline-queue";
import { posColor } from "@/lib/pos/colors";
import { cn } from "@/lib/utils";
import {
  BOOT_CACHE, CASHIER_IDLE_MS, OUTLET_KEY, lineOptions, lineTitle, lineUnitPrice, TERMINAL_CART_KEY, cacheDisplayState, displayChannel, getTerminalKey, isNetworkError, qtyLabel, runAndAck, runOnKkt,
  type Boot, type CartLine, type DisplayMsg, type PosProduct, type Receipt, type Shift,
} from "./lib";
import { resolveWeightScan } from "@/lib/pos/weight-scan";
import { applyStockDeltas, canShowExactStock, mergeOutletStock, stockLabel, stockTone, type OutletStockRow } from "@/lib/pos/stock";
import { ModifierSheet } from "./parts/modifiers";
import { ApprovalDialog, CloseShiftDialog, DiscountDialog, LockScreen, MoneyDialog, QtyDialog, SetPinDialog, WeightDialog, XReportDialog } from "./parts/dialogs";
import { DisplayPairDialog, type DisplaySession } from "./parts/display-pair";
import { PaymentDialog, type PayInput } from "./parts/payment";
import { ReceiptStatus, ReceiptsSheet } from "./parts/receipts";
import { PreordersSheet, type PosOrderRow } from "./parts/preorders";
import { SmartPanel, type Insights } from "./parts/smart";
import { displaySuggestion } from "@/lib/pos/display-content";
import { CoachStrip } from "./parts/coach";
import { ShiftRecapCard, type ShiftRecap } from "./parts/recap";
import { MakeTerminalDialog, SidePanel, TerminalLock, useUnreadMessages } from "./parts/terminal";
import { shouldIdleLock } from "@/lib/pos/terminal";

type Approval = { userId: string; pin: string } | null;
interface SaleResult { receipt: Receipt | null; totalKop: number; changeKop: number; offline: boolean; fiscalError: string | null; emulated: boolean }

const SALE_QUEUE_LABEL = (total: number) => `${formatRub(total)} · ${new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}`;

export function PosApp() {
  const [boot, setBoot] = useState<Boot | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [online, setOnline] = useState(true);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [discount, setDiscount] = useState<{ bp: number; kop: number }>({ bp: 0, kop: 0 });
  const [group, setGroup] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [weightFor, setWeightFor] = useState<{ product: PosProduct; key?: string; grams?: number } | null>(null);
  const [qtyKey, setQtyKey] = useState<string | null>(null);
  /** Выбор модификаторов: новая строка (без key) или правка строки чека (key). */
  const [modFor, setModFor] = useState<{ product: PosProduct; qtyMilli: number; key?: string; initial?: string[] } | null>(null);
  const [discountOpen, setDiscountOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [displayPay, setDisplayPay] = useState<DisplayPay | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [receiptsOpen, setReceiptsOpen] = useState(false);
  const [receiptsKey, setReceiptsKey] = useState(0);
  const [ordersOpen, setOrdersOpen] = useState(false);
  const [focusOrderId, setFocusOrderId] = useState<string | null>(null);
  const [newOrdersCount, setNewOrdersCount] = useState(0);
  const [liveOrderToasts, setLiveOrderToasts] = useState<PosOrderRow[]>([]);
  const knownOrderIdsRef = useRef<Set<string> | null>(null);
  const [demoHidden, setDemoHidden] = useState(() => typeof window !== "undefined" && window.sessionStorage.getItem("hos_pos_demo_banner") === "0");
  const [xShift, setXShift] = useState<Shift | null>(null);
  const [xPrinting, setXPrinting] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [shiftRecap, setShiftRecap] = useState<{ recap: ShiftRecap; shiftNo: number; leave: "terminal" | "gate"; netKop: number } | null>(null);
  const recapRef = useRef(shiftRecap);
  recapRef.current = shiftRecap;
  const [openShiftOpen, setOpenShiftOpen] = useState(false);
  const [cashOp, setCashOp] = useState<"CASH_IN" | "CASH_OUT" | null>(null);
  const [pinOpen, setPinOpen] = useState(false);
  const [pinCandidates, setPinCandidates] = useState<{ id: string; name: string; hasPin: boolean }[] | null>(null);
  const [locked, setLocked] = useState<false | "gate" | "change">(false);
  const [approval, setApproval] = useState<{ reason: string; resolve: (a: Approval) => void } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<SaleResult | null>(null);
  const [queue, setQueue] = useState<{ count: number; rejected: number }>({ count: 0, rejected: 0 });
  const [stockVerifiedOutlet, setStockVerifiedOutlet] = useState<string | null>(null);
  const [stockBoot, bumpStockBoot] = useState(0);
  const stockRequest = useRef(0);
  const invalidateStock = useCallback(() => { stockRequest.current++; setStockVerifiedOutlet(null); }, []);
  const [insights, setInsights] = useState<Insights | null>(null);
  const [displayOpen, setDisplayOpen] = useState(false);
  const [displaySession, setDisplaySession] = useState<DisplaySession | null>(null);
  const [displayBusy, setDisplayBusy] = useState(false);
  /** Раздел системы поверх кассы (мессенджер, задачи, «Ещё»). */
  const [panel, setPanel] = useState<{ title: string; href: string } | null>(null);
  const [idleLocked, setIdleLocked] = useState(false);
  const [makeTerminalOpen, setMakeTerminalOpen] = useState(false);
  const lastActivity = useRef(0);
  const cartRestored = useRef(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const postTimer = useRef<number>(0);

  const outletId = boot?.outletId ?? null;
  const settings = boot?.settings;
  const emulated = settings?.mode === "emulator";
  const q = useMemo(() => (typeof window !== "undefined" && outletId ? new OfflineQueue(window.hlebnoKassa?.queueStorage ?? window.localStorage, outletId) : null), [outletId]);
  const scale = useMemo(() => (emulated ? new EmulatorScale() : new SerialScaleStub()), [emulated]);
  const exactStock = canShowExactStock({ online, currentOutlet: outletId, verifiedOutlet: stockVerifiedOutlet, queued: queue.count });
  const outletName = boot?.outlets.find((o) => o.id === outletId)?.name ?? "";

  // ── Загрузка ──
  const load = useCallback(async (oid?: string | null) => {
    invalidateStock();
    const want = oid ?? (typeof window !== "undefined" ? window.localStorage.getItem(OUTLET_KEY) : null);
    try {
      const b = await api<Boot>("GET", `/pos/bootstrap${want ? `?outletId=${encodeURIComponent(want)}` : ""}`);
      setBoot(b); setOnline(true); setBootError(null); bumpStockBoot((n) => n + 1);
      setLocked((cur) => (b.cashierAuthenticated ? (cur === "change" ? "change" : false) : "gate"));
      if (b.outletId) window.localStorage.setItem(OUTLET_KEY, b.outletId);
      window.localStorage.setItem(BOOT_CACHE, JSON.stringify(b));
    } catch (e) {
      if (isNetworkError(e)) {
        setOnline(false);
        const cached = window.localStorage.getItem(BOOT_CACHE);
        if (cached) {
          const b = JSON.parse(cached) as Boot;
          setBoot(b);
          if (!b.cashierAuthenticated) setLocked("gate");
          return;
        }
        setBootError("Нет связи с сервером, и касса ещё ни разу не открывалась на этом устройстве");
      } else setBootError(e instanceof ApiError ? e.message : "Не удалось открыть кассу");
    }
  }, [invalidateStock]);
  useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); }, [load]);

  // Простой: на кассе точки — блокировка с PIN того же кассира (минуты из настроек кассы), иначе — снова «Кто за кассой?».
  const idleMin = boot?.terminal ? boot.terminal.idleLockMin : CASHIER_IDLE_MS / 60_000;
  const isTerminal = !!boot?.terminal;
  const bumpActivity = useCallback(() => { lastActivity.current = Date.now(); }, []);
  useEffect(() => {
    if (!boot?.cashierAuthenticated || locked || idleLocked || !idleMin) return;
    lastActivity.current = Date.now();
    const evts: (keyof WindowEventMap)[] = ["pointerdown", "keydown", "touchstart", "wheel"];
    for (const e of evts) window.addEventListener(e, bumpActivity, { passive: true });
    const t = window.setInterval(() => {
      if (!shouldIdleLock(lastActivity.current, Date.now(), idleMin)) return;
      if (isTerminal) setIdleLocked(true); else setLocked("gate");
    }, 10_000);
    return () => {
      for (const e of evts) window.removeEventListener(e, bumpActivity);
      window.clearInterval(t);
    };
  }, [boot?.cashierAuthenticated, locked, idleLocked, idleMin, isTerminal, bumpActivity]);

  const refreshShift = useCallback(async () => {
    if (!outletId) return;
    try {
      const shift = await api<Shift | null>("GET", `/pos/shift?outletId=${outletId}`);
      setBoot((b) => (b ? { ...b, shift } : b));
      setOnline(true);
    } catch (e) { if (isNetworkError(e)) setOnline(false); }
  }, [outletId]);

  const patchCatalog = useCallback((next: (products: PosProduct[]) => PosProduct[]) => {
    setBoot((b) => {
      if (!b) return b;
      const products = next(b.catalog.products);
      const catalog = { ...b.catalog, products };
      const updated = { ...b, catalog };
      try { window.localStorage.setItem(BOOT_CACHE, JSON.stringify(updated)); } catch { /* квота или режим инкогнито */ }
      return updated;
    });
  }, []);

  const refreshStock = useCallback(async () => {
    if (!outletId || !q) return;
    const pending = q.list();
    if (pending.length) {
      invalidateStock();
      setQueue({ count: pending.length, rejected: pending.filter((item) => item.rejected).length });
      return;
    }
    const request = ++stockRequest.current;
    try {
      const res = await api<{ products: OutletStockRow[] }>("GET", `/pos/stock?outletId=${encodeURIComponent(outletId)}`);
      if (request !== stockRequest.current || q.list().length) return;
      patchCatalog((products) => mergeOutletStock(products, res.products));
      setQueue({ count: 0, rejected: 0 });
      setStockVerifiedOutlet(outletId);
      setOnline(true);
    } catch (e) {
      if (request !== stockRequest.current) return;
      setStockVerifiedOutlet(null);
      if (isNetworkError(e)) setOnline(false);
    }
  }, [outletId, patchCatalog, q, invalidateStock]);

  const loadInsights = useCallback(async () => {
    if (!outletId) return;
    try { setInsights(await api<Insights>("GET", `/pos/insights?outletId=${outletId}`)); } catch { /* подсказки необязательны */ }
  }, [outletId]);
  const cashierId = boot?.cashier?.id;
  const shiftKey = `${boot?.shift?.id ?? ""}:${boot?.shift?.status ?? ""}`;
  useEffect(() => {
    const first = setTimeout(() => void loadInsights(), 0);
    const t = setInterval(() => void loadInsights(), 5 * 60_000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [loadInsights, cashierId, shiftKey]);
  useEffect(() => {
    if (!outletId) return;
    const first = setTimeout(() => void refreshStock(), 0);
    const t = setInterval(() => void refreshStock(), 30_000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [outletId, refreshStock, cashierId, shiftKey, stockBoot]);

  // Разблокировка Web Audio при первом взаимодействии с кассой
  useEffect(() => {
    const unlock = () => unlockPosAudio();
    window.addEventListener("pointerdown", unlock, { passive: true, once: true });
    window.addEventListener("keydown", unlock, { passive: true, once: true });
    window.addEventListener("touchstart", unlock, { passive: true, once: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
      window.removeEventListener("touchstart", unlock);
    };
  }, []);

  const syncPolledOrders = useCallback((rows: PosOrderRow[], notifyNew: boolean) => {
    setNewOrdersCount(rows.filter((r) => r.status === "NEW").length);
    const prev = knownOrderIdsRef.current;
    if (!prev) {
      knownOrderIdsRef.current = new Set(rows.map((r) => r.id));
      return;
    }
    const arrived = notifyNew ? rows.filter((r) => r.status === "NEW" && !prev.has(r.id)) : [];
    for (const r of rows) prev.add(r.id);
    if (arrived.length > 0) {
      playNewOrderChime();
      setLiveOrderToasts((cur) => {
        const existing = new Set(cur.map((x) => x.id));
        const fresh = arrived.filter((x) => !existing.has(x.id));
        return [...fresh, ...cur].slice(0, 3);
      });
    }
  }, []);

  // Фоновый поллинг входящих предзаказов раз в 9 секунд с учётом видимости вкладки
  useEffect(() => {
    knownOrderIdsRef.current = null;
    let alive = true;
    if (!outletId) {
      const reset = setTimeout(() => {
        if (!alive) return;
        setNewOrdersCount(0);
        setLiveOrderToasts([]);
      }, 0);
      return () => { alive = false; clearTimeout(reset); };
    }
    const poll = async (allowNotify: boolean) => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      try {
        const rows = await api<PosOrderRow[]>("GET", `/pos/orders?outletId=${outletId}`);
        if (alive) syncPolledOrders(rows, allowNotify);
      } catch {
        // тихо игнорируем сетевые сбои при фоновом поллинге
      }
    };
    const first = setTimeout(() => {
      if (!alive) return;
      setNewOrdersCount(0);
      setLiveOrderToasts([]);
      void poll(false);
    }, 0);
    const timer = setInterval(() => void poll(true), 9_000);
    const onVis = () => { if (document.visibilityState === "visible") void poll(true); };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      alive = false;
      clearTimeout(first);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [outletId, syncPolledOrders]);

  // ── Офлайн-очередь ──
  const syncQueue = useCallback(async () => {
    if (!q) return;
    const r = await q.flush(async (item) => {
      try {
        await api("POST", "/pos/receipts", item.payload);
        return "sent";
      } catch (e) {
        if (isNetworkError(e)) throw e;
        return { rejected: e instanceof ApiError ? e.message : "Ошибка" };
      }
    });
    const items = q.list();
    setQueue({ count: items.length, rejected: items.filter((x) => x.rejected).length });
    if (r.sent) { toast.success(`Отправлено чеков из очереди: ${r.sent}`); setOnline(true); void refreshShift(); void refreshStock(); setReceiptsKey((k) => k + 1); }
    if (r.failed) toast.error("Часть чеков из очереди сервер не принял — откройте очередь");
  }, [q, refreshShift, refreshStock]);

  useEffect(() => {
    if (!q) return;
    const first = setTimeout(() => { const items = q.list(); setQueue({ count: items.length, rejected: items.filter((x) => x.rejected).length }); }, 0);
    const t = setInterval(() => { if (q.list().some((x) => !x.rejected)) void syncQueue(); }, 20_000);
    const on = () => { setOnline(true); void syncQueue(); void load(outletId); };
    const off = () => { invalidateStock(); setOnline(false); };
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => { clearTimeout(first); clearInterval(t); window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, [q, syncQueue, load, outletId, invalidateStock]);

  // Кассир сменился на кассе точки: чек предыдущего кассира продолжается.
  useEffect(() => {
    if (!boot?.terminal || !boot.outletId || cartRestored.current) return;
    cartRestored.current = true;
    const raw = window.sessionStorage.getItem(TERMINAL_CART_KEY);
    if (!raw) return;
    window.sessionStorage.removeItem(TERMINAL_CART_KEY);
    try {
      const saved = JSON.parse(raw) as { outletId: string; cart: CartLine[]; discount: { bp: number; kop: number } };
      if (saved.outletId !== boot.outletId || !saved.cart?.length) return;
      const ids = new Set(boot.catalog.products.map((p) => p.id));
      const t = window.setTimeout(() => {
        setCart(saved.cart.filter((l) => ids.has(l.product.id)));
        setDiscount(saved.discount ?? { bp: 0, kop: 0 });
        toast.info("Чек предыдущего кассира сохранён — можно продолжить");
      }, 0);
      return () => window.clearTimeout(t);
    } catch { /* повреждённые данные — начинаем с пустого чека */ }
  }, [boot]);

  // ── Корзина ──
  const priced = useMemo(() => priceCart(cart.map((l) => ({ productId: l.product.id, name: lineTitle(l), priceKop: lineUnitPrice(l), qtyMilli: l.qtyMilli, isWeighted: l.product.isWeighted, unit: l.product.unit })), { percentBp: discount.bp, kop: discount.kop }), [cart, discount]);
  const count = cart.reduce((a, l) => a + (l.product.isWeighted ? 1 : l.qtyMilli / 1000), 0);

  useEffect(() => { channel.current = displayChannel(); return () => channel.current?.close(); }, []);

  const ensureDisplay = useCallback(async (rotate = false) => {
    if (!outletId) return null;
    const session = await api<DisplaySession>("POST", "/pos/display/session", { outletId, terminalKey: getTerminalKey(), rotate });
    setDisplaySession(session);
    return session;
  }, [outletId]);
  useEffect(() => {
    if (!outletId) return;
    const t = window.setTimeout(() => void ensureDisplay(false).catch(() => undefined), 0);
    return () => window.clearTimeout(t);
  }, [outletId, ensureDisplay]);
  function openDisplayHere() {
    setDisplayOpen(false);
    const w = window.open("/pos/display", "hos-pos-display", "popup,width=1024,height=768");
    if (!w) {
      // На телефоне всплывающее окно часто блокируется — открываем экран в этой же вкладке.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- смена вкладки на том же устройстве, не переход роутера
      window.location.href = "/pos/display";
    }
  }

  const post = useCallback((m: DisplayMsg, immediate = false) => {
    channel.current?.postMessage(m);
    if (outletId) cacheDisplayState(outletId, m);
    const send = () => {
      if (!outletId) return;
      void api("POST", "/pos/display", { outletId, terminalKey: getTerminalKey(), state: m, at: Date.now() }).catch(() => undefined);
    };
    window.clearTimeout(postTimer.current);
    if (immediate || m.type !== "cart") send();
    else postTimer.current = window.setTimeout(send, 250);
  }, [outletId]);
  useEffect(() => () => window.clearTimeout(postTimer.current), []);
  /** Подсказка покупателю на экране: тот же подбор «к чеку», что в помощнике продавца. */
  const displayHint = useMemo(() => {
    if (!boot || !insights || !cart.length) return null;
    const gn = new Map(boot.catalog.groups.map((g) => [g.id, g.name]));
    const lite = boot.catalog.products.map((p) => ({ id: p.id, name: p.name, groupId: p.groupId, groupName: p.groupId ? gn.get(p.groupId) ?? null : null, priceKop: p.priceKop, isWeighted: p.isWeighted }));
    return displaySuggestion(cart.map((l) => l.product.id), insights.coStats, lite);
  }, [boot, insights, cart]);
  useEffect(() => {
    if (result) return;
    const lines = priced.lines.map((l, i) => ({ name: l.name, qty: qtyLabel(l.qtyMilli, !!cart[i]?.product.isWeighted, cart[i]?.product.unit), amountKop: l.amountKop }));
    if (payOpen && cart.length) post({ type: "paying", lines, totalKop: priced.totalKop, pay: displayPay }, true);
    else if (!cart.length) post({ type: "idle", outlet: outletName || null }, true);
    else post({ type: "cart", lines, subtotalKop: priced.subtotalKop, discountKop: priced.discountKop, totalKop: priced.totalKop, hint: displayHint });
  }, [cart, priced, post, outletName, result, payOpen, displayPay, displayHint]);

  /** Добавить строку: тот же товар с тем же набором модификаторов складывается, другой набор — отдельная строка. */
  const addLine = useCallback((p: PosProduct, qtyMilli: number, modIds: string[] = []) => {
    setCart((c) => {
      if (!p.isWeighted) {
        const k = selectionKey(modIds);
        const i = c.findIndex((l) => l.product.id === p.id && selectionKey(l.modIds ?? []) === k);
        if (i >= 0) return c.map((l, j) => (j === i ? { ...l, qtyMilli: l.qtyMilli + qtyMilli } : l));
      }
      return [...c, { key: newId(), product: p, qtyMilli, ...(modIds.length ? { modIds } : {}) }];
    });
    setResult(null);
  }, []);

  const addProduct = useCallback((p: PosProduct, qtyMilli?: number) => {
    if (p.isWeighted && !qtyMilli) { setWeightFor({ product: p }); return; }
    // У товара есть модификаторы (молоко, сироп…): сначала выбор, значения по умолчанию уже отмечены.
    if (p.modifierGroups?.length) { setModFor({ product: p, qtyMilli: qtyMilli ?? 1000 }); return; }
    addLine(p, qtyMilli ?? 1000);
  }, [addLine]);

  /** Изменить модификаторы строки чека; если такая строка уже есть, количества складываются. */
  const applyMods = useCallback((key: string, modIds: string[]) => {
    setCart((c) => {
      const cur = c.find((l) => l.key === key);
      if (!cur) return c;
      const k = selectionKey(modIds);
      const twin = cur.product.isWeighted ? undefined : c.find((l) => l.key !== key && l.product.id === cur.product.id && selectionKey(l.modIds ?? []) === k);
      if (twin) return c.filter((l) => l.key !== key).map((l) => (l.key === twin.key ? { ...l, qtyMilli: l.qtyMilli + cur.qtyMilli } : l));
      return c.map((l) => (l.key === key ? { ...l, modIds: modIds.length ? modIds : undefined } : l));
    });
  }, []);

  const handleScan = useCallback((code: string) => {
    const products = boot?.catalog.products ?? [];
    const weight = resolveWeightScan(code, products);
    if (weight.kind === "ambiguous") {
      toast.error("Весовая этикетка соответствует нескольким товарам. Проверьте PLU в ассортименте.");
      return;
    }
    if (weight.kind === "found") { addProduct(weight.product, weight.product.isWeighted ? weight.grams : 1000); return; }
    if (weight.kind === "not-found") { toast.error("Товар по весовой этикетке не найден"); return; }
    const up = code.trim().toUpperCase();
    const p = products.find((x) => x.barcode === code) ?? products.find((x) => x.sku?.toUpperCase() === up);
    if (p) addProduct(p);
    else toast.error(`Товар со штрихкодом ${code} не найден`);
  }, [boot, addProduct]);

  // Сканер-клавиатура: быстрый ввод цифр и Enter вне полей ввода.
  useEffect(() => {
    let buf = "", last = 0;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (document.querySelector("[role=dialog]")) return;
      const now = Date.now();
      if (now - last > 80) buf = "";
      last = now;
      if (e.key === "Enter") { if (buf.length >= 6) { handleScan(buf); e.preventDefault(); } buf = ""; return; }
      if (/^\d$/.test(e.key)) buf += e.key;
      else if (e.key === "/") { e.preventDefault(); searchRef.current?.focus(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handleScan]);

  const visible = useMemo(() => {
    const all = boot?.catalog.products ?? [];
    const s = search.trim().toLowerCase();
    // Артикул ищем и без дефиса: «хл0003» и «ХЛ-0003» находят один товар.
    const flat = s.replace(/[\s-]/g, "");
    if (s) return all.filter((p) => p.name.toLowerCase().includes(s) || p.barcode?.includes(s) || p.pluCode === s || (!!flat && !!p.sku?.toLowerCase().replace(/-/g, "").includes(flat)));
    return group ? all.filter((p) => p.groupId === group) : all;
  }, [boot, group, search]);
  const groupIndex = useMemo(() => new Map((boot?.catalog.groups ?? []).map((g, i) => [g.id, i])), [boot]);

  // ── Подтверждение управляющего ──
  const askApproval = (reason: string) => new Promise<Approval>((resolve) => setApproval({ reason, resolve }));
  async function withApproval<T>(fn: (a: Approval) => Promise<T>): Promise<T | null> {
    try {
      return await fn(null);
    } catch (e) {
      if (e instanceof ApiError && e.code === "approval_required") {
        for (;;) {
          const a = await askApproval(e.message);
          if (!a) return null;
          try {
            const r = await fn(a);
            setApproval(null);
            return r;
          } catch (e2) {
            if (e2 instanceof ApiError && (e2.status === 400 || e2.status === 403 || e2.status === 429)) { toast.error(e2.message); continue; }
            setApproval(null);
            throw e2;
          }
        }
      }
      throw e;
    }
  }

  const payApi = makePayApi({ outletId: outletId ?? "", payments: boot?.payments, online, allowOfflineSale: true, purpose: "SALE", withApproval, onDisplay: setDisplayPay });

  // ── Продажа ──
  async function checkout(p: PayInput) {
    if (!boot || !outletId || !settings) return;
    const clientId = newId();
    const payload = {
      clientId, outletId, lines: cart.map((l) => ({ productId: l.product.id, qtyMilli: l.qtyMilli, priceKop: lineUnitPrice(l), modifierIds: l.modIds ?? [] })),
      discountBp: discount.kop ? 0 : discount.bp, discountKop: discount.kop, cardKop: p.cardKop, sbpKop: p.sbpKop, paymentIds: p.paymentIds, tenderedKop: p.tenderedKop, cardRrn: p.cardRrn, cardAuthCode: p.cardAuthCode,
      customerContact: p.customerContact, electronicOnly: p.electronicOnly,
      // Карта подтверждена по слипу без связи: чек идёт как офлайн-продажа и в сверке помечен ручным.
      ...(p.offlineCard ? { offline: true, soldAt: new Date().toISOString() } : {}),
    };
    const total = priced.totalKop;
    const change = Math.max(0, p.tenderedKop - (total - p.cardKop));
    try {
      const res = await withApproval((approval) => api<{ receipt: Receipt; task: never }>("POST", "/pos/receipts", { ...payload, approval }));
      if (!res) return;
      let receipt = res.receipt;
      let fiscalError: string | null = null;
      if (res.task) {
        setBusy("Печать чека на кассе…");
        fiscalError = await runAndAck(res.task, settings, "receipt", receipt.id);
        receipt = await api<Receipt>("GET", `/pos/receipts/${receipt.id}`).catch(() => receipt);
        setBusy(null);
      } else if (receipt.status === "FAILED") fiscalError = receipt.fiscalError;
      finishSale({ receipt, totalKop: total, changeKop: change, offline: false, fiscalError, emulated: receipt.fiscalMode === "emulator" });
    } catch (e) {
      setBusy(null);
      if (!isNetworkError(e)) { toast.error(e instanceof ApiError ? e.message : "Ошибка"); throw e; }
      // Нет связи с сервером: в режиме «ККТ на этом ПК» пробиваем чек сразу, затем ставим в очередь.
      setOnline(false);
      let fiscal: FiscalResult | null = null;
      let fiscalTaskId: string | null = null;
      if (settings.mode === "browser") {
        const lines = priced.lines.map((l) => ({ name: l.name, priceKop: l.priceKop, qtyMilli: l.qtyMilli, amountKop: l.amountKop, isWeighted: !!l.isWeighted }));
        fiscalTaskId = newId();
        try {
          setBusy("Нет связи с сервером. Печать чека на кассе…");
          fiscal = await runOnKkt({ id: fiscalTaskId, kind: "sell", operator: { name: boot.cashier.name }, receipt: { lines, totalKop: total, cashKop: total - p.cardKop, cardKop: p.cardKop, tenderedKop: p.tenderedKop, customerContact: p.customerContact, electronicOnly: p.electronicOnly } }, settings);
        } catch (fe) {
          setBusy(null);
          toast.error(`Чек не пробит: ${(fe as Error).message}`);
          throw fe;
        }
        setBusy(null);
      }
      try {
        if (!q) throw new Error("Очередь ещё не готова");
        q.add({ clientId, payload: { ...payload, offline: true, soldAt: new Date().toISOString(), fiscal: fiscal ? { ...fiscal, info: undefined } : null, fiscalTaskId }, label: SALE_QUEUE_LABEL(total) });
      } catch {
        toast.error(fiscal
          ? "Чек напечатан, но не сохранён в очередь. Не пробивайте его повторно. Позовите управляющего для сверки."
          : "Не удалось сохранить офлайн-чек. Проверьте очередь и связь перед повторной оплатой.");
        throw new Error("Чек не записан в очередь");
      }
      setQueue((s) => ({ ...s, count: s.count + 1 }));
      finishSale({ receipt: null, totalKop: total, changeKop: change, offline: true, fiscalError: null, emulated: settings.mode === "emulator" });
    }
  }

  function finishSale(r: SaleResult) {
    invalidateStock();
    setPayOpen(false); setCartOpen(false);
    setCart([]); setDiscount({ bp: 0, kop: 0 });
    setResult(r);
    const rc = r.receipt;
    const qr = rc && rc.status === "FISCALIZED" && rc.fnNumber && rc.fiscalDocNumber && rc.fiscalSign ? receiptQrString({ at: rc.fiscalAt ?? rc.soldAt, totalKop: rc.totalKop, fnNumber: rc.fnNumber, docNumber: rc.fiscalDocNumber, sign: rc.fiscalSign }) : null;
    post({ type: "paid", totalKop: r.totalKop, changeKop: r.changeKop, qr, emulated: r.emulated, receiptId: rc?.id ?? null }, true);
    void refreshShift();
    void loadInsights();
    patchCatalog((products) => applyStockDeltas(products, cart.map((l) => ({ productId: l.product.id, qtyMilli: -l.qtyMilli }))));
    // Без связи сервер ещё не списал остаток — не затираем локальный сдвиг устаревшим ответом.
    if (!r.offline) void refreshStock();
    setReceiptsKey((k) => k + 1);
  }

  // ── Чеки: возврат, повтор, аннулирование ──
  async function doRefund(r: Receipt, lines: { lineId: string; qtyMilli: number }[], reason: string) {
    if (!settings) return false;
    try {
      const res = await withApproval((approval) => api<{ receipt: Receipt; task: never }>("POST", `/pos/receipts/${r.id}/refund`, { clientId: newId(), lines, approval, reason: reason || null }));
      if (!res) return false;
      if (res.task) {
        setBusy("Печать чека возврата…");
        const err = await runAndAck(res.task, settings, "receipt", res.receipt.id);
        setBusy(null);
        if (err) toast.error(`Возврат записан, но ККТ ответила: ${err}. Повторите пробитие в списке чеков`);
      }
      toast.success(`Возврат ${formatRub(res.receipt.totalKop)}${res.receipt.cashKop ? ` · выдайте наличными ${formatRub(res.receipt.cashKop)}` : ""}${res.receipt.cardKop - (res.receipt.sbpKop ?? 0) > 0 ? ` · на карту ${formatRub(res.receipt.cardKop - (res.receipt.sbpKop ?? 0))}` : ""}${res.receipt.sbpKop ? ` · по СБП ${formatRub(res.receipt.sbpKop)}` : ""}`);
      void refreshShift();
      void refreshStock();
      return true;
    } catch (e) {
      setBusy(null);
      toast.error(e instanceof ApiError ? e.message : "Нет связи с сервером — возврат возможен только онлайн");
      return false;
    }
  }
  async function doRetry(r: Receipt) {
    if (!settings) return;
    try {
      const res = await api<{ receipt: Receipt; task: never }>("POST", `/pos/receipts/${r.id}/retry`);
      let err: string | null = res.receipt.status === "FAILED" ? res.receipt.fiscalError : null;
      if (res.task) { setBusy("Печать чека…"); err = await runAndAck(res.task, settings, "receipt", r.id); setBusy(null); }
      if (err) toast.error(err); else toast.success("Чек пробит");
      void refreshShift();
    } catch (e) { setBusy(null); toast.error(e instanceof ApiError ? e.message : "Нет связи"); }
  }
  async function doCancel(r: Receipt, reason: string) {
    try {
      const res = await withApproval((approval) => api<Receipt>("POST", `/pos/receipts/${r.id}/cancel`, { reason, approval }));
      if (!res) return false;
      toast.success("Чек аннулирован, продажа и списание отменены");
      void refreshShift();
      void refreshStock();
      return true;
    } catch (e) { toast.error(e instanceof ApiError ? e.message : "Нет связи"); return false; }
  }

  // ── Смена ──
  async function openShift(cash: number) {
    if (!outletId || !settings) return;
    try {
      const res = await api<{ shift: Shift; task: never }>("POST", "/pos/shifts", { outletId, openingCashKop: cash });
      if (res.task) {
        setBusy("Открытие смены на кассе…");
        const err = await runAndAck(res.task, settings, "shift-open", res.shift.id);
        setBusy(null);
        if (err) toast.error(`Смена в системе открыта, но ККТ ответила: ${err}`);
      }
      toast.success(`Смена №${res.shift.number} открыта`);
      setOpenShiftOpen(false);
      await refreshShift();
    } catch (e) { setBusy(null); toast.error(e instanceof ApiError ? e.message : "Нет связи с сервером"); }
  }
  async function closeShift(counted: number | null) {
    const sh = boot?.shift;
    if (!sh || !settings) return;
    try {
      setBusy("Подводим итоги смены…");
      const res = await api<{ shift: Shift; task: never; loggedOut?: boolean; recap: ShiftRecap | null }>("POST", `/pos/shifts/${sh.id}/close`, { countedCashKop: counted });
      if (res.task) {
        setBusy("Печать Z-отчёта…");
        const err = await runAndAck(res.task, settings, "shift-close", res.shift.id);
        if (err) toast.error(`Смена закрыта в системе, но ККТ ответила: ${err}. Закройте смену на кассе вручную`);
      }
      setBusy(null);
      const z = res.shift.zReport;
      const recap = res.recap ?? (z ? { revenueKop: z.netKop, normKop: null, receipts: z.salesCount, avgCheckKop: z.averageKop, earnedKop: 0, goals: [], tip: "", text: `Смена №${sh.number} закрыта. Выручка ${formatRub(z.netKop)}.`, usedModel: false, coldStart: false } : null);
      setCloseOpen(false);
      if (recap) {
        setShiftRecap({ recap, shiftNo: sh.number, leave: res.loggedOut ? "terminal" : "gate", netKop: z?.netKop ?? recap.revenueKop });
        return;
      }
      leaveAfterClose(res.loggedOut ? "terminal" : "gate", sh.number, z?.netKop ?? 0);
    } catch (e) { setBusy(null); toast.error(e instanceof ApiError ? e.message : "Нет связи с сервером"); }
  }
  function leaveAfterClose(leave: "terminal" | "gate", shiftNo: number, netKop: number) {
    if (leave === "terminal") {
      // Касса точки: после Z-отчёта (и разбора) сотрудник вышел из системы — на экран «Добро пожаловать».
      window.sessionStorage.removeItem(TERMINAL_CART_KEY);
      window.setTimeout(() => {
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- сессия завершена сервером, полная загрузка экрана входа
        window.location.href = `/terminal?closed=${shiftNo}&net=${netKop}`;
      }, 300);
      return;
    }
    setBoot((b) => (b ? { ...b, shift: null, cashierAuthenticated: false } : b));
    // Сначала закрываем диалог, затем экран входа — так iOS не роняет вкладку при снятии модалки.
    window.setTimeout(() => setLocked("gate"), 50);
  }
  const dismissRecap = useCallback(() => {
    const card = recapRef.current;
    setShiftRecap(null);
    if (card) leaveAfterClose(card.leave, card.shiftNo, card.netKop);
  }, []);
  async function showX() {

    const sh = boot?.shift;
    if (!sh) return;
    try { setXShift(await api<Shift>("GET", `/pos/shifts/${sh.id}`)); } catch (e) { toast.error(e instanceof ApiError ? e.message : "Нет связи"); }
  }
  async function printX() {
    if (!xShift || !settings) return;
    setXPrinting(true);
    try {
      const res = await api<{ task: never; fiscalError: string | null }>("POST", `/pos/shifts/${xShift.id}/x`);
      const err = res.task ? await runAndAck(res.task, settings, null, null) : res.fiscalError;
      if (err) toast.error(err); else toast.success(emulated ? "X-отчёт сформирован (эмулятор)" : "X-отчёт напечатан");
    } catch (e) { toast.error(e instanceof ApiError ? e.message : "Нет связи"); } finally { setXPrinting(false); }
  }
  async function doCashOp(kop: number, reason: string) {
    const sh = boot?.shift;
    if (!sh || !cashOp || !settings) return;
    try {
      const res = await api<{ op: { id: string }; task: never }>("POST", `/pos/shifts/${sh.id}/cash`, { type: cashOp, amountKop: kop, reason: reason || null });
      if (res.task) { setBusy("Касса…"); const err = await runAndAck(res.task, settings, "cash", res.op.id); setBusy(null); if (err) toast.error(err); }
      toast.success(`${cashOp === "CASH_IN" ? "Внесение" : "Изъятие"} ${formatRub(kop)}`);
      setCashOp(null);
      await refreshShift();
    } catch (e) { setBusy(null); toast.error(e instanceof ApiError ? e.message : "Нет связи"); }
  }

  // ── Кассиры ──
  async function cashierLogin(userId: string, pin: string) {
    if (!outletId) return;
    try {
      await api("POST", "/pos/cashier", { outletId, userId, pin });
      setLocked(false);
      await load(outletId);
      toast.success("Кассир сменён");
    } catch (e) { toast.error(e instanceof ApiError ? e.message : "Нет связи"); }
  }
  /** Касса точки: сменить кассира — выйти из профиля и вернуться на «Добро пожаловать». Чек переходит следующему кассиру. */
  async function switchCashier() {
    if (cart.length && outletId) window.sessionStorage.setItem(TERMINAL_CART_KEY, JSON.stringify({ outletId, cart, discount }));
    setBusy("Выход…");
    await api("POST", "/auth/logout").catch(() => undefined);
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- после выхода полная загрузка экрана входа кассы
    window.location.href = "/terminal";
  }
  const changeCashier = () => (boot?.terminal ? void switchCashier() : setLocked("change"));
  async function leaveTerminalMode() {
    try {
      await api("DELETE", "/terminal");
      toast.success("Режим кассы на этом браузере выключен");
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- сессии на кассе завершены, полная перезагрузка
      window.location.href = "/login";
    } catch (e) { toast.error(e instanceof ApiError ? e.message : "Не удалось"); }
  }
  const openPanel = useCallback((title: string, href: string) => setPanel({ title, href }), []);
  const unread = useUnreadMessages(!!boot?.nav?.messenger, !!boot?.demo, () => openPanel("Мессенджер", "/messenger"));

  async function openPin() {
    setPinCandidates(null);
    if (boot?.sessionUser.canManageUsers) setPinCandidates(await api<{ id: string; name: string; hasPin: boolean }[]>("GET", "/pos/pin-candidates").catch(() => null));
    setPinOpen(true);
  }

  async function writeOffShowcase() {
    if (!outletId) return;
    setBusy("Списание витрины…");
    try {
      const act = await api<{ id: string; number: number; warnings?: { name: string }[] }>("POST", "/pos/write-off-showcase", { outletId, reason: "EXPIRED" });
      toast.success(`Черновик акта списания №${act.number} создан. Его нужно провести в разделе «Склад → Списания».`);
      if (act.warnings?.length) toast.warning("По части позиций не хватает остатка — проверьте акт перед проведением");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Не удалось создать акт");
    } finally { setBusy(null); }
  }

  if (bootError) return <div className="flex h-dvh items-center justify-center p-6 text-center text-sm text-muted-foreground"><div><p>{bootError}</p><Button className="mt-3" variant="outline" onClick={() => load()}><RefreshCw /> Повторить</Button></div></div>;
  if (!boot) return <div className="flex h-dvh items-center justify-center"><Loader2 className="size-6 animate-spin text-muted-foreground" /></div>;

  const nav = boot.nav ?? { messenger: false, tasks: false, more: [] };
  const shift = boot.shift;
  const canSell = !!shift && !shift.expired;
  const qtyLine = cart.find((l) => l.key === qtyKey) ?? null;

  const cartPanel = (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch]">
        {cart.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground">
            <ShoppingBasket className="size-8 opacity-50" />
            <p>Чек пуст. Нажмите на товар или отсканируйте штрихкод.</p>
          </div>
        ) : priced.lines.map((l, i) => {
          const c = cart[i];
          return (
            <div key={c.key} className="flex items-center gap-2 border-b px-3 py-2.5">
              <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setQtyKey(c.key)}>
                <div className="truncate text-sm font-medium">{c.product.name}</div>
                {c.modIds?.length ? <div className="line-clamp-2 text-xs text-olive" data-testid="cart-mods">{modifiersLabel(lineOptions(c))}</div> : null}
                <div className="text-xs text-muted-foreground">{formatRub(l.priceKop)}{c.product.isWeighted ? " / кг" : ""}{l.discountKop ? ` · скидка ${formatRub(l.discountKop)}` : ""}</div>
              </button>
              {c.product.isWeighted ? (
                <button type="button" className="num rounded-lg border px-2 py-1 text-sm" onClick={() => setWeightFor({ product: c.product, key: c.key, grams: c.qtyMilli })}>{qtyLabel(c.qtyMilli, true)}</button>
              ) : (
                <div className="flex items-center gap-1">
                  <Button size="icon" variant="outline" className="size-9 rounded-lg" aria-label="Меньше" onClick={() => setCart((cs) => cs.flatMap((x) => (x.key !== c.key ? [x] : x.qtyMilli > 1000 ? [{ ...x, qtyMilli: x.qtyMilli - 1000 }] : [])))}><Minus /></Button>
                  <span className="num w-7 text-center text-sm font-medium">{c.qtyMilli / 1000}</span>
                  <Button size="icon" variant="outline" className="size-9 rounded-lg" aria-label="Больше" onClick={() => setCart((cs) => cs.map((x) => (x.key === c.key ? { ...x, qtyMilli: x.qtyMilli + 1000 } : x)))}><Plus /></Button>
                </div>
              )}
              <div className="num w-20 shrink-0 text-right text-sm font-semibold">{formatRub(l.amountKop)}</div>
            </div>
          );
        })}
      </div>
      <div className="border-t p-3">
        <div className="mb-2 flex items-center justify-between text-sm text-muted-foreground">
          <span>Позиций: {cart.length}</span>
          <div className="flex gap-1">
            <Button size="sm" variant="ghost" disabled={!cart.length} onClick={() => setDiscountOpen(true)}><Percent /> {priced.discountKop ? `−${formatRub(priced.discountKop)}` : "Скидка"}</Button>
            <Button size="sm" variant="ghost" disabled={!cart.length} onClick={() => { setCart([]); setDiscount({ bp: 0, kop: 0 }); }}><Trash2 /> Очистить</Button>
          </div>
        </div>
        <div className="mb-3 flex items-end justify-between">
          <span className="text-sm text-muted-foreground">Итого</span>
          <span className="num text-3xl font-semibold tracking-tight">{formatRub(priced.totalKop)}</span>
        </div>
        {canSell ? (
          <Button className="h-14 w-full rounded-xl bg-olive text-lg text-olive-foreground hover:bg-olive/90" disabled={!cart.length} onClick={() => setPayOpen(true)}>
            <Banknote className="size-5" /> Оплата
          </Button>
        ) : shift?.expired ? (
          <Button className="h-14 w-full rounded-xl text-base" variant="destructive" onClick={() => setCloseOpen(true)}>Смена дольше 24 ч — закрыть смену</Button>
        ) : (
          <Button className="h-14 w-full rounded-xl text-base" onClick={() => setOpenShiftOpen(true)}>Открыть смену</Button>
        )}
      </div>
    </div>
  );

  const outletPicker = (cls: string) => boot.outlets.length > 1 ? (
    <select className={`h-9 min-w-0 shrink rounded-lg border bg-background px-2 text-sm ${cls}`} value={outletId ?? ""} onChange={(e) => { setCart([]); void load(e.target.value); }} aria-label="Точка">
      {boot.outlets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
    </select>
  ) : <span className={`min-w-0 truncate text-sm text-muted-foreground ${cls}`}>{outletName}</span>;
  const statusPills = (
    <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-1.5 sm:flex-nowrap">
      {shift ? <Pill tone={shift.expired ? "danger" : "olive"}>Смена №{shift.number}</Pill> : <Pill tone="warning">Смена закрыта</Pill>}
      {emulated ? <Pill tone="info"><Cpu className="size-3" />Эмулятор ККТ</Pill> : <Pill tone="dark"><Cpu className="size-3" />АТОЛ</Pill>}
      {!online && <Pill tone="danger"><CloudOff className="size-3" />Офлайн</Pill>}
      {queue.count > 0 && <button type="button" onClick={() => void syncQueue()}><Pill tone={queue.rejected ? "danger" : "warning"}><RefreshCw className="size-3" />Очередь: {queue.count}</Pill></button>}
    </div>
  );

  const demoBanners = boot.demo && !demoHidden ? (
    <div className="relative border-b bg-muted/60 py-1.5 pr-9 pl-3 text-xs text-muted-foreground md:text-center">
      {!boot.terminal && boot.canTerminals && (
        <p className="mb-1 text-foreground">Попробуйте режим кассового компьютера: <button type="button" className="font-medium underline underline-offset-2" onClick={() => setMakeTerminalOpen(true)}>сделать этот браузер кассой точки</button><span className="hidden md:inline"> — появится экран «Добро пожаловать» со входом по имени и PIN</span>.</p>
      )}
      <p>Демо: эмулятор ККТ, чеки не фискальные. PIN: продавец Анна Смирнова — 2468, управляющая Марина Орлова — 1357.</p>
      <button type="button" className="absolute top-1 right-1 rounded-md p-1.5 hover:bg-muted" aria-label="Скрыть демо-подсказку" onClick={() => { setDemoHidden(true); try { window.sessionStorage.setItem("hos_pos_demo_banner", "0"); } catch { /* приватный режим */ } }}><X className="size-3.5" /></button>
    </div>
  ) : null;

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background">
      {/* Верхняя панель */}
      <header className="flex h-14 shrink-0 items-center gap-2 border-b bg-card px-2 sm:px-3">
        {boot.terminal?.pinSession
          ? <span className="hidden shrink-0 text-sm font-semibold tracking-tight sm:block">ладно.<span className="text-muted-foreground"> · Касса</span></span>
          : <Link href="/" className="hidden shrink-0 text-sm font-semibold tracking-tight sm:block" title="Вернуться в ладно. OS">ладно.<span className="text-muted-foreground"> · Касса</span></Link>}
        <div className="hidden min-w-0 flex-1 items-center gap-2 overflow-x-auto sm:flex">
          {outletPicker("max-w-[14rem]")}
          {statusPills}
        </div>
        <div className="flex min-w-0 flex-1 items-center justify-end gap-1 sm:flex-none">
          <div className="flex min-w-0 items-center gap-0.5">
            <span className="flex min-w-0 items-center gap-1 px-1 text-sm" title="Кассир">
              <UserRound className="size-4 shrink-0" />
              <span className="min-w-0 truncate font-medium sm:max-w-[9rem]">{boot.cashier.name}</span>
            </span>
            <Button variant="ghost" className="h-9 shrink-0 px-2 text-xs sm:text-sm" onClick={changeCashier} title="Сменить кассира">Сменить<span className="hidden xl:inline">&nbsp;кассира</span></Button>
          </div>
          <PanelButtons nav={nav} unread={unread} onOpen={openPanel} className="hidden sm:flex" />
          <Button variant="outline" className="relative h-9 px-2.5" disabled={!outletId} onClick={() => setOrdersOpen(true)} aria-label="Предзаказы">
            <ClipboardList />
            <span className="hidden lg:inline">Заказы</span>
            {newOrdersCount > 0 && (
              <span
                data-testid="pos-new-orders-badge"
                className="num inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1.5 text-[11px] font-semibold leading-none text-destructive-foreground"
              >
                {newOrdersCount > 99 ? "99+" : newOrdersCount}
              </span>
            )}
          </Button>
          <Button variant="outline" className="h-9 px-2.5" onClick={() => setReceiptsOpen(true)} aria-label="Чеки"><ReceiptIcon /><span className="hidden sm:inline">Чеки</span></Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button variant="outline" className="h-9 px-2.5" aria-label="Меню кассы"><Menu /><ChevronDown className="hidden sm:block" /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              <DropdownMenuLabel>Смена</DropdownMenuLabel>
              {shift ? (
                <>
                  <DropdownMenuItem onSelect={() => void showX()}>X-отчёт</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setCashOp("CASH_IN")}>Внесение наличных</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setCashOp("CASH_OUT")}>Изъятие наличных</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setCloseOpen(true)}>Закрыть смену (Z-отчёт)</DropdownMenuItem>
                </>
              ) : <DropdownMenuItem onSelect={() => setOpenShiftOpen(true)}>Открыть смену</DropdownMenuItem>}
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={!outletId} onSelect={() => setOrdersOpen(true)}><ClipboardList /> Предзаказы</DropdownMenuItem>
              <DropdownMenuItem onSelect={changeCashier}><Lock /> Сменить кассира</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void openPin()}><KeyRound /> PIN для кассы</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => { setDisplayOpen(true); void ensureDisplay(false).catch(() => undefined); }}><MonitorSmartphone /> Экран покупателя</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => { void load(outletId); void syncQueue(); }}><RefreshCw /> Обновить каталог</DropdownMenuItem>
              <DropdownMenuItem disabled={!outletId} onSelect={() => void writeOffShowcase()}><ClipboardMinus /> Списать остаток витрины</DropdownMenuItem>
              {boot.sessionUser.canSettings && <DropdownMenuItem asChild><Link href="/integrations#atol"><Settings2 /> Настройки ККТ</Link></DropdownMenuItem>}
              {!boot.terminal && boot.canTerminals && <DropdownMenuItem disabled={!outletId} onSelect={() => setMakeTerminalOpen(true)}><MonitorCheck /> Сделать этот браузер кассой точки</DropdownMenuItem>}
              {/* Выключить режим кассы и выйти из него может только руководитель, вошедший по паролю; кассир по PIN — только сменить кассира. */}
              {boot.terminal && boot.canTerminals && <DropdownMenuItem onSelect={() => void leaveTerminalMode()}><MonitorOff /> Выключить режим кассы на браузере</DropdownMenuItem>}
              <DropdownMenuSeparator />
              {boot.terminal ? (
                !boot.terminal.pinSession && <DropdownMenuItem onSelect={() => void switchCashier()}><LogOut /> Выйти ({boot.cashier.name})</DropdownMenuItem>
              ) : (
                <>
                  {boot.cashier.id !== boot.sessionUser.id && <DropdownMenuItem onSelect={async () => { await api("DELETE", "/pos/cashier"); await load(outletId); }}><LogOut /> Выйти кассиру ({boot.cashier.name})</DropdownMenuItem>}
                </>
              )}
              {!boot.terminal?.pinSession && <DropdownMenuItem asChild><Link href="/"><LayoutDashboard /> В ладно. OS</Link></DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      {/* Телефон: точка и статусы — второй строкой, разделы системы — третьей. */}
      <div className="shrink-0 space-y-1.5 border-b bg-card px-2 py-1.5 sm:hidden">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {outletPicker("max-w-full")}
          {statusPills}
        </div>
        {(nav.messenger || nav.tasks || nav.more.length > 0) && <PanelButtons nav={nav} unread={unread} onOpen={openPanel} className="grid grid-cols-3" wide />}
      </div>
      {/* ПК и планшет: демо-плашки над кассой; на телефоне — внутри прокрутки каталога (см. ниже). */}
      <div className="hidden md:block">{demoBanners}</div>

      <main className="flex min-h-0 flex-1">
        {/* Каталог */}
        {/* Телефон: прокручивается весь столбец (плашки, помощник, коуч, поиск, плитки) — товары всегда достижимы.
            Планшет и ПК: прокручивается только сетка товаров. */}
        <section className="flex min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain md:overflow-visible">
          <div className="md:hidden">{demoBanners}</div>
          <SmartPanel insights={insights} products={boot.catalog.products} groups={boot.catalog.groups} cartIds={cart.map((l) => l.product.id)} shift={shift} onAdd={(p) => addProduct(p)} />
          {boot.cashierAuthenticated && <CoachStrip cashierId={boot.cashier.id} refreshKey={`${receiptsKey}:${shift?.id ?? ""}:${shift?.status ?? ""}`} onOpen={nav.more.some((m) => m.key === "earnings") ? () => openPanel("Мой заработок", "/earnings") : undefined} />}
          <div className="sticky top-0 z-10 flex shrink-0 flex-col gap-2 border-b bg-background p-2 sm:p-3 md:static">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                ref={searchRef} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Поиск по названию, артикулу или штрихкоду  ( / )"
                className="h-11 rounded-xl pr-10 pl-9 text-base"
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    const v = search.trim();
                    if (/^\d{6,14}$/.test(v)) { handleScan(v); setSearch(""); }
                    else if (visible.length === 1) { addProduct(visible[0]); setSearch(""); }
                  }
                  if (e.key === "Escape") setSearch("");
                }}
              />
              {search ? <button type="button" className="absolute top-1/2 right-3 -translate-y-1/2 text-muted-foreground" onClick={() => setSearch("")} aria-label="Очистить поиск"><X className="size-4" /></button>
                : <ScanBarcode className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />}
            </div>
            <div className="-mx-2 flex gap-1.5 overflow-x-auto px-2 pb-0.5 sm:-mx-3 sm:px-3">
              <GroupChip active={!group && !search} onClick={() => { setGroup(null); setSearch(""); }} label="Все" />
              {boot.catalog.groups.map((g, i) => <GroupChip key={g.id} active={group === g.id && !search} color={posColor(null, i)} onClick={() => { setGroup(g.id); setSearch(""); }} label={g.name} />)}
            </div>
          </div>
          <div className="p-2 pb-24 sm:p-3 md:min-h-0 md:flex-1 md:overflow-y-auto md:pb-3">
            {visible.length === 0 ? (
              <p className="p-8 text-center text-sm text-muted-foreground">{boot.catalog.products.length ? "Ничего не найдено." : "В ассортименте нет активных товаров с ценой. Добавьте их в разделе «Ассортимент»."}</p>
            ) : (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
                {visible.map((p) => <Tile key={p.id} p={p} stockVerified={exactStock} showSku={!!search.trim()} color={posColor(p.color, groupIndex.get(p.groupId ?? "") ?? 0)} inCart={cart.filter((l) => l.product.id === p.id).reduce((a, l) => a + (p.isWeighted ? 1 : l.qtyMilli / 1000), 0)} onClick={() => addProduct(p)} />)}
              </div>
            )}
          </div>
        </section>

        {/* Чек (планшет и ПК) */}
        <aside className="hidden w-[340px] shrink-0 flex-col border-l bg-card md:flex lg:w-[400px]">
          <div className="flex h-11 shrink-0 items-center justify-between border-b px-3 text-sm font-semibold">Чек {shift && <span className="text-xs font-normal text-muted-foreground">{shift.totals.salesCount} чек. за смену · {formatRub(shift.totals.netKop)}</span>}</div>
          {cartPanel}
        </aside>
      </main>

      {/* Телефон: нижняя панель с суммой */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t bg-card p-2 md:hidden">
        <Button className="h-14 w-full justify-between rounded-xl px-4 text-base" onClick={() => setCartOpen(true)} variant={cart.length ? "default" : "outline"}>
          <span className="flex items-center gap-2"><ShoppingBasket className="size-5" /> Чек · {count % 1 ? count.toFixed(0) : count} поз.</span>
          <span className="num text-lg font-semibold">{formatRub(priced.totalKop)}</span>
        </Button>
      </div>
      <Sheet open={cartOpen} onOpenChange={setCartOpen}>
        <SheetContent side="bottom" className="flex h-[88dvh] flex-col gap-0 rounded-t-2xl p-0">
          <SheetHeader className="border-b py-3"><SheetTitle>Чек</SheetTitle></SheetHeader>
          {cartPanel}
        </SheetContent>
      </Sheet>

      {/* Диалоги */}
      {weightFor && (
        <WeightDialog key={weightFor.key ?? weightFor.product.id} product={weightFor.product} initialGrams={weightFor.grams} scale={scale} onClose={() => setWeightFor(null)} onConfirm={(g) => {
          if (weightFor.key) setCart((c) => c.map((l) => (l.key === weightFor.key ? { ...l, qtyMilli: g } : l)));
          else addProduct(weightFor.product, g);
          setWeightFor(null);
        }} />
      )}
      <ModifierSheet
        product={modFor?.product ?? null} initial={modFor?.initial} confirmLabel={modFor?.key ? "Сохранить" : "Добавить в чек"}
        onClose={() => setModFor(null)}
        onConfirm={(ids) => { if (modFor?.key) applyMods(modFor.key, ids); else if (modFor) addLine(modFor.product, modFor.qtyMilli, ids); setModFor(null); }}
      />
      <QtyDialog key={qtyKey ?? "none"} line={qtyLine} onMods={qtyLine?.product.modifierGroups?.length ? () => { if (qtyLine) setModFor({ product: qtyLine.product, qtyMilli: qtyLine.qtyMilli, key: qtyLine.key, initial: qtyLine.modIds ?? [] }); setQtyKey(null); } : undefined} onClose={() => setQtyKey(null)} onSave={(qm) => { setCart((c) => c.map((l) => (l.key === qtyKey ? { ...l, qtyMilli: qm } : l))); setQtyKey(null); }} onRemove={() => { setCart((c) => c.filter((l) => l.key !== qtyKey)); setQtyKey(null); }} onWeight={() => { if (qtyLine) setWeightFor({ product: qtyLine.product, key: qtyLine.key, grams: qtyLine.qtyMilli }); setQtyKey(null); }} />
      <DiscountDialog open={discountOpen} subtotalKop={priced.subtotalKop} maxPercent={boot.settings.maxDiscountPercent} onClose={() => setDiscountOpen(false)} onApply={(d) => { setDiscount(d); setDiscountOpen(false); }} />
      <DisplayPairDialog
        open={displayOpen}
        session={displaySession}
        busy={displayBusy}
        onClose={() => setDisplayOpen(false)}
        onOpenHere={openDisplayHere}
        onRotate={() => { setDisplayBusy(true); void ensureDisplay(true).catch((e) => toast.error(e instanceof Error ? e.message : "Не удалось обновить код")).finally(() => setDisplayBusy(false)); }}
      />
      <PaymentDialog open={payOpen} totalKop={priced.totalKop} pay={payApi} onClose={() => setPayOpen(false)} onPay={checkout} />
      {liveOrderToasts.length > 0 && (
        <div
          data-testid="pos-new-order-toasts"
          className="pointer-events-none fixed right-3 top-16 left-3 z-50 flex flex-col items-end gap-2 sm:left-auto sm:w-96"
        >
          {liveOrderToasts.map((o) => (
            <div
              key={o.id}
              data-testid={`pos-new-order-toast-${o.id}`}
              className="pointer-events-auto w-full rounded-2xl border border-primary/30 bg-card p-3.5 shadow-xl ring-1 ring-black/5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">
                    <span className="inline-block size-2 rounded-full bg-destructive" />
                    <span>Новый заказ №{o.number}</span>
                    {o.source === "SITE" && <Pill tone="info">С сайта</Pill>}
                  </div>
                  <div className="mt-1 truncate text-xs text-muted-foreground">
                    {o.customer?.name ?? "Без клиента"} · <span className="num font-semibold text-foreground">{formatRub(o.totalKop)}</span>
                  </div>
                  {o.dueAt && (
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      Выдача: <span className="font-medium text-foreground">{formatDateTime(o.dueAt)}</span>
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setLiveOrderToasts((cur) => cur.filter((x) => x.id !== o.id))}
                  className="rounded-lg p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                  aria-label="Закрыть уведомление"
                >
                  <X className="size-4" />
                </button>
              </div>
              <div className="mt-2.5 flex items-center justify-end gap-2">
                <Button
                  size="sm"
                  className="h-8 rounded-lg px-3 text-xs"
                  onClick={() => {
                    setLiveOrderToasts((cur) => cur.filter((x) => x.id !== o.id));
                    setFocusOrderId(o.id);
                    setOrdersOpen(true);
                  }}
                >
                  Открыть
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
      {outletId && (
        <PreordersSheet
          open={ordersOpen}
          onOpenChange={setOrdersOpen}
          outletId={outletId}
          focusOrderId={focusOrderId}
          onFocusOrderHandled={() => setFocusOrderId(null)}
          onOrdersLoaded={(rows) => syncPolledOrders(rows, false)}
          onChanged={() => { void refreshShift(); void refreshStock(); setReceiptsKey((k) => k + 1); }}
        />
      )}
      <ReceiptsSheet open={receiptsOpen} onOpenChange={setReceiptsOpen} shiftId={shift?.id ?? null} outletId={outletId} reloadKey={receiptsKey} onRefund={doRefund} onRetry={doRetry} onCancel={doCancel} />
      <XReportDialog shift={xShift} onClose={() => setXShift(null)} onPrint={printX} printing={xPrinting} />
      {closeOpen && shift && <CloseShiftDialog shift={shift} onClose={() => setCloseOpen(false)} onConfirm={closeShift} />}
      {shiftRecap && <ShiftRecapCard recap={shiftRecap.recap} shiftNo={shiftRecap.shiftNo} onDone={dismissRecap} />}
      <MoneyDialog open={openShiftOpen} allowZero title="Открыть смену" description="Сколько наличных в денежном ящике на начало смены (размен)." submitLabel="Открыть смену" quick={[0, 200000, 300000, 500000]} onClose={() => setOpenShiftOpen(false)} onSubmit={(k) => openShift(k)} />
      <MoneyDialog open={!!cashOp} withReason title={cashOp === "CASH_IN" ? "Внесение наличных" : "Изъятие наличных"} description={shift ? `Сейчас в кассе должно быть ${formatRub(shift.totals.expectedCashKop)}` : undefined} submitLabel={cashOp === "CASH_IN" ? "Внести" : "Изъять"} onClose={() => setCashOp(null)} onSubmit={doCashOp} />
      <SetPinDialog open={pinOpen} candidates={pinCandidates} onClose={() => setPinOpen(false)} onSave={async (pin, userId) => {
        try { await api("POST", "/pos/pin", { pin, userId }); toast.success("PIN сохранён"); setPinOpen(false); void load(outletId); } catch (e) { toast.error(e instanceof ApiError ? e.message : "Ошибка"); }
      }} />
      <ApprovalDialog open={!!approval} reason={approval?.reason ?? ""} approvers={boot.cashiers.filter((c) => c.canApprove)} onClose={() => { approval?.resolve(null); setApproval(null); }} onApprove={async (a) => { approval?.resolve(a); }} />
      <SidePanel panel={panel} onActivity={bumpActivity} onClose={() => { setPanel(null); window.dispatchEvent(new Event("hos:unread-refresh")); }} />
      <MakeTerminalDialog open={makeTerminalOpen} outlet={boot.outlets.find((o) => o.id === outletId) ?? null} onClose={() => setMakeTerminalOpen(false)} onDone={async () => {
        setMakeTerminalOpen(false);
        toast.success("Этот браузер теперь касса точки");
        await api("POST", "/auth/logout").catch(() => undefined);
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- переход на экран входа кассы после выхода
        window.location.href = "/terminal";
      }} />
      {idleLocked && boot.terminal && (
        <TerminalLock name={boot.cashier.name} hasPin={boot.cashier.hasPin} onUnlocked={() => { lastActivity.current = Date.now(); setIdleLocked(false); }} onSwitch={() => void switchCashier()} />
      )}
      {!boot.terminal && (!boot.cashierAuthenticated || locked) && (
        <LockScreen
          cashiers={boot.cashiers}
          outlet={outletName}
          onLogin={cashierLogin}
          onCancel={boot.cashierAuthenticated && locked === "change" ? () => setLocked(false) : undefined}
          canManagePin={boot.canTerminals || boot.sessionUser.canManageUsers}
          gate={boot.gate}
          onSetPin={() => void openPin()}
        />
      )}

      <Dialog open={!!result} onOpenChange={(o) => !o && setResult(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{result?.fiscalError ? "Чек записан, но не пробит" : result?.offline ? "Чек сохранён без связи" : "Чек пробит"}</DialogTitle>
            <DialogDescription>
              {result?.receipt ? <>Чек №{shift?.number}-{result.receipt.number} · {formatRub(result.totalKop)}{result.receipt.fiscalDocNumber ? ` · ФД ${result.receipt.fiscalDocNumber}` : ""}</> : result && `${formatRub(result.totalKop)} · отправится на сервер автоматически, когда появится связь`}
            </DialogDescription>
          </DialogHeader>
          {result && result.changeKop > 0 && (
            <div className="rounded-xl bg-olive-soft px-4 py-3 dark:bg-olive/15">
              <div className="text-xs text-muted-foreground">Сдача</div>
              <div className="num text-4xl font-semibold text-olive">{formatRub(result.changeKop)}</div>
            </div>
          )}
          {result?.receipt && <div className="flex flex-wrap gap-1.5"><ReceiptStatus r={result.receipt} />{result.offline && <Pill tone="warning"><Wifi className="size-3" />В очереди</Pill>}</div>}
          {result?.fiscalError && <p className="rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive">{result.fiscalError}. Откройте «Чеки» → этот чек → «Повторить пробитие».</p>}
          <Button className="h-12 rounded-xl text-base" onClick={() => { setResult(null); post({ type: "idle", outlet: outletName || null }, true); }}>Новый чек</Button>
        </DialogContent>
      </Dialog>

      {busy && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-background/70 backdrop-blur-sm" role="status">
          <div className="flex items-center gap-3 rounded-2xl border bg-card px-5 py-4 text-sm shadow-lg"><Loader2 className="size-5 animate-spin" />{busy}</div>
        </div>
      )}
    </div>
  );
}

function GroupChip({ label, active, onClick, color }: { label: string; active: boolean; onClick: () => void; color?: string }) {
  return (
    <button type="button" onClick={onClick} className={cn("flex h-10 shrink-0 items-center gap-2 rounded-xl border px-3.5 text-sm font-medium transition-colors", active ? "border-foreground bg-foreground text-background" : "bg-card hover:bg-muted")}>
      {color && <span className="size-2.5 rounded-full" style={{ background: color }} aria-hidden />}{label}
    </button>
  );
}

function Tile({ p, color, inCart, onClick, showSku, stockVerified }: { p: PosProduct; color: string; inCart: number; onClick: () => void; showSku?: boolean; stockVerified: boolean }) {
  const stock = p.stock ?? null;
  const tone = stock && stockVerified ? stockTone({ ...stock, isWeighted: p.isWeighted || stock.unit === "кг" }) : null;
  return (
    <button
      type="button" onClick={onClick}
      className={cn("group relative flex h-32 flex-col overflow-hidden rounded-xl border text-left transition-transform active:scale-[0.97] sm:h-36", tone === "out" && "opacity-55")}
      style={{ background: `color-mix(in oklch, ${color} 14%, var(--card))`, borderColor: `color-mix(in oklch, ${color} 35%, var(--border))` }}
    >
      {p.imageId ? (
        // eslint-disable-next-line @next/next/no-img-element -- фото из вложений через защищённый API, без оптимизатора
        <img src={`/api/v1/attachments/${p.imageId}`} alt="" className="h-16 w-full object-cover sm:h-20" loading="lazy" onError={(e) => { e.currentTarget.style.display = "none"; }} />
      ) : <span className="h-6 w-full shrink-0 border-t-[6px]" style={{ borderColor: color }} aria-hidden />}
      <span className="flex min-h-0 flex-1 flex-col justify-between p-2.5">
        <span className="min-w-0">
          <span className="line-clamp-2 text-sm leading-tight font-medium">{p.name}</span>
          {showSku && p.sku && <span className="num block truncate text-[11px] text-muted-foreground" data-testid="tile-sku">{p.sku}</span>}
        </span>
        <span className="flex items-end justify-between gap-1">
          <span className="num text-base font-semibold">{formatRub(p.priceKop)}</span>
          {p.isWeighted && <span className="rounded-md bg-background/70 px-1.5 py-0.5 text-[11px] text-muted-foreground">за кг</span>}
          {!!p.modifierGroups?.length && <span className="rounded-md bg-background/70 px-1.5 py-0.5 text-[11px] text-muted-foreground">+ добавки</span>}
        </span>
      </span>
      {stock && (
        <span
          className={cn(
            "absolute top-1 left-1.5 z-[1] rounded-md px-1.5 py-0.5 text-[11px] leading-tight font-semibold whitespace-nowrap shadow-sm",
            tone === "low" ? "bg-warning text-black" : "bg-background/80 text-muted-foreground",
          )}
          data-testid="tile-stock"
          title={!stockVerified ? "Остаток не сверён с сервером. Проверьте очередь чеков и связь." : tone === "out" ? "Нет на витрине по учёту — продажа не блокируется" : `Остаток на витрине точки: ${stockLabel({ ...stock, isWeighted: p.isWeighted || stock.unit === "кг" })}`}
        >
          {stockVerified ? stockLabel({ ...stock, isWeighted: p.isWeighted || stock.unit === "кг" }) : "не сверено"}
        </span>
      )}
      {(p.expiry || inCart > 0) && (
        // Правый верхний угол: метка срока и счётчик в корзине в один ряд (счётчик — у самого края), имя не перекрывают.
        <span className="absolute top-1 right-1.5 flex items-center gap-1" data-testid="tile-corner">
          {p.expiry && (
            <span
              className="rounded-md bg-warning px-1.5 py-0.5 text-[11px] leading-tight font-semibold whitespace-nowrap text-black shadow-sm"
              data-testid="tile-expiry" title={`Срок годности до ${p.expiry.until.split("-").reverse().join(".")}: не успеет разойтись ~${p.expiry.units} шт. Продайте — получите бонус`}
            >
              срок{p.expiry.daysLeft <= 0 ? " сегодня" : p.expiry.daysLeft === 1 ? " завтра" : ""}
            </span>
          )}
          {inCart > 0 && <span className="flex size-6 items-center justify-center rounded-full bg-foreground text-xs font-semibold text-background">{inCart}</span>}
        </span>
      )}
    </button>
  );
}

/** Кнопки разделов поверх кассы: мессенджер (с непрочитанными), мои задачи, «Ещё». */
function PanelButtons({ nav, unread, onOpen, className, wide }: { nav: Boot["nav"]; unread: number; onOpen: (title: string, href: string) => void; className?: string; wide?: boolean }) {
  const btn = cn("relative h-9 gap-1.5 px-2.5", wide && "w-full");
  return (
    <div className={cn("items-center gap-1", className)}>
      {nav.messenger && (
        <Button variant="ghost" className={btn} onClick={() => onOpen("Мессенджер", "/messenger")} aria-label={unread ? `Мессенджер: непрочитано ${unread}` : "Мессенджер"}>
          <MessagesSquare /><span className={cn(!wide && "hidden lg:inline")}>Мессенджер</span>
          {unread > 0 && <span className="num min-w-4 rounded-full bg-olive px-1 text-center text-[10px] leading-4 font-semibold text-olive-foreground">{unread > 99 ? "99+" : unread}</span>}
        </Button>
      )}
      {nav.tasks && (
        <Button variant="ghost" className={btn} onClick={() => onOpen("Мои задачи", "/tasks")}>
          <ListTodo /><span className={cn(!wide && "hidden lg:inline")}>Мои задачи</span>
        </Button>
      )}
      {nav.more.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" className={btn}><LayoutGrid /><span className={cn(!wide && "hidden lg:inline")}>Ещё</span></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            <DropdownMenuLabel>Открыть поверх кассы</DropdownMenuLabel>
            {nav.more.map((m) => <DropdownMenuItem key={m.key} onSelect={() => onOpen(m.label, m.href)}>{m.label}</DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
