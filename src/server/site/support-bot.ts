import { createHash, timingSafeEqual } from "node:crypto";
import { db } from "@/server/db";
import { ORDER_PAYMENT_LABELS } from "@/lib/labels";
import { orderStatusLabel } from "@/server/site/telegram-order-status";
import { handleJobsGroupCallback } from "@/server/site/jobs-bot";

/**
 * Многопользовательская поддержка гостей через @ladno_support_agent
 * и закрытую Telegram-супергруппу с включёнными темами (Forum Topics).
 */

const TG_TIMEOUT_MS = 6000;
const TG_MAX_HTML_LEN = 4096;
const DEFAULT_OS_BASE_URL = "https://hlebno-os-qa.vercel.app";

let cachedBotUserId: number | null = null;

function supportBotToken(): string | null {
  return (
    process.env.SITE_SUPPORT_TG_BOT_TOKEN?.trim() ||
    process.env.LADNO_SUPPORT_TG_BOT_TOKEN?.trim() ||
    null
  );
}

export function getSupportOsBaseUrl(): string {
  const raw = process.env.APP_URL?.trim().replace(/\/+$/, "") || "";
  if (!raw || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(raw)) {
    return DEFAULT_OS_BASE_URL;
  }
  return raw;
}

export function buildSupportTopicUrl(
  groupChatId: string | null | undefined,
  topicId: number | null | undefined,
): string | null {
  if (!groupChatId || !topicId || topicId <= 0) return null;
  const trimmed = groupChatId.trim();
  if (!trimmed.startsWith("-100")) return null;
  const numericId = trimmed.slice(4);
  if (!/^\d+$/.test(numericId)) return null;
  return `https://t.me/c/${numericId}/${topicId}`;
}

export function verifySiteSupportTelegramWebhookSecret(headerValue: string | null): boolean {
  const expected =
    process.env.SITE_SUPPORT_TG_WEBHOOK_SECRET?.trim() ||
    process.env.SITE_TG_WEBHOOK_SECRET?.trim() ||
    null;
  if (!expected || !headerValue) return false;
  const a = createHash("sha256").update(headerValue).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function rub(kop: bigint | number): string {
  const v = Number(kop) / 100;
  return v.toLocaleString("ru-RU", { maximumFractionDigits: 2 }).replace(/\u00a0/g, " ") + " ₽";
}

function truncateText(s: string, max: number): string {
  const clean = s.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return clean.slice(0, Math.max(1, max - 1)).trimEnd() + "…";
}

function formatMskDateTime(d: Date): string {
  return new Intl.DateTimeFormat("ru-RU", {
    timeZone: "Europe/Moscow",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

function formatMskDate(d: Date): string {
  return new Intl.DateTimeFormat("ru-RU", {
    timeZone: "Europe/Moscow",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(d);
}

function formatLineQty(qtyMilli: number): string {
  const v = qtyMilli / 1000;
  return v.toLocaleString("ru-RU", { maximumFractionDigits: 3 }).replace(/\u00a0/g, " ");
}

export function loyaltyTierLabel(totalSpentKop: bigint | number): string {
  const spent = Math.floor(Number(totalSpentKop) / 100);
  if (spent >= 50000) return "Про";
  if (spent >= 15000) return "Свой";
  return "Старт";
}

export function normalizePhoneDigits(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let digits = raw.replace(/\D/g, "");
  if (digits.length === 10) digits = "7" + digits;
  else if (digits.length === 11 && digits.startsWith("8")) digits = "7" + digits.slice(1);
  return /^7\d{10}$/.test(digits) ? digits : null;
}

export function samePhone(a: string | null | undefined, b: string | null | undefined): boolean {
  const da = normalizePhoneDigits(a);
  const dbPhone = normalizePhoneDigits(b);
  return Boolean(da && dbPhone && da === dbPhone);
}

export function parseStartOrderNumber(text: string | undefined): number | null {
  if (!text) return null;
  const m = text.trim().match(/^\/start(?:@[A-Za-z0-9_]+)?\s+order_(\d{1,9})(?:\s|$)/i);
  if (!m) return null;
  const n = Number.parseInt(m[1], 10);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export function parseOrderBindCommand(text: string | undefined): number | null {
  if (!text) return null;
  const m = text
    .trim()
    .match(/^\/order(?:@[A-Za-z0-9_]+)?(?:[\s_]+[#№]?(\d{1,9}))(?:\s|$)/i);
  if (!m) return null;
  const n = Number.parseInt(m[1], 10);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export function isInfoCommand(text: string | undefined): boolean {
  if (!text) return false;
  return /^\/info(?:@[A-Za-z0-9_]+)?(?:\s|$)/i.test(text.trim());
}

export function isStartCommand(text: string | undefined): boolean {
  if (!text) return false;
  return /^\/start(?:@[A-Za-z0-9_]+)?(?:\s|$)/i.test(text.trim());
}

export function isBindSupportCommand(text: string | undefined): boolean {
  if (!text) return false;
  return /^\/bind_support(?:@[A-Za-z0-9_]+)?(?:\s|$)/i.test(text.trim());
}

export function isCloseCommand(text: string | undefined): boolean {
  if (!text) return false;
  return /^\/close(?:@[A-Za-z0-9_]+)?(?:\s|$)/i.test(text.trim());
}

export function isInternalNote(text: string | undefined, caption?: string | undefined): boolean {
  const body = (text ?? caption ?? "").trimStart();
  return body.startsWith("!");
}

export function isAnySlashCommand(text: string | undefined): boolean {
  return (text ?? "").trimStart().startsWith("/");
}

export function buildTopicTitle(params: {
  orderNumber?: number | null;
  guestName?: string | null;
  guestUsername?: string | null;
}): string {
  const clean = (v: string | null | undefined) =>
    (v ?? "").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
  const name = clean(params.guestName);
  const username = clean(params.guestUsername).replace(/^@/, "");
  const who = name || (username ? `@${username}` : "гость");
  const raw = params.orderNumber ? `Заказ №${params.orderNumber} · ${who}` : `Обращение · ${who}`;
  return raw.slice(0, 128) || "Обращение · гость";
}

type TgUser = {
  id: number;
  is_bot?: boolean;
  first_name?: string;
  last_name?: string;
  username?: string;
};

type TgChat = {
  id: number;
  type: "private" | "group" | "supergroup" | "channel";
  title?: string;
  is_forum?: boolean;
};

type TgMessage = {
  message_id: number;
  message_thread_id?: number;
  from?: TgUser;
  chat: TgChat;
  text?: string;
  caption?: string;
  forum_topic_created?: unknown;
  forum_topic_closed?: unknown;
  forum_topic_reopened?: unknown;
  forum_topic_edited?: unknown;
  general_forum_topic_hidden?: unknown;
  general_forum_topic_unhidden?: unknown;
  pinned_message?: unknown;
  new_chat_members?: unknown;
  left_chat_member?: unknown;
  new_chat_title?: unknown;
  new_chat_photo?: unknown;
  delete_chat_photo?: unknown;
  migrate_to_chat_id?: unknown;
  migrate_from_chat_id?: unknown;
};

type TgCallbackQuery = {
  id: string;
  from: TgUser;
  message?: TgMessage;
  data?: string;
};

type TgUpdate = {
  update_id?: number;
  message?: TgMessage;
  callback_query?: TgCallbackQuery;
};

type TgResponse<T = unknown> = {
  ok: boolean;
  description?: string;
  error_code?: number;
  result?: T;
};

function formatTgUserName(u: TgUser | undefined): string {
  if (!u) return "Сотрудник";
  const full = [u.first_name, u.last_name].filter(Boolean).join(" ").trim();
  if (full) return full;
  if (u.username) return `@${u.username}`;
  return `ID ${u.id}`;
}

function isServiceMessage(msg: TgMessage): boolean {
  return Boolean(
    msg.forum_topic_created ||
      msg.forum_topic_closed ||
      msg.forum_topic_reopened ||
      msg.forum_topic_edited ||
      msg.general_forum_topic_hidden ||
      msg.general_forum_topic_unhidden ||
      msg.pinned_message ||
      msg.new_chat_members ||
      msg.left_chat_member ||
      msg.new_chat_title ||
      msg.new_chat_photo ||
      msg.delete_chat_photo ||
      msg.migrate_to_chat_id ||
      msg.migrate_from_chat_id,
  );
}

async function tgCall<T = unknown>(
  method: string,
  payload: Record<string, unknown> = {},
): Promise<TgResponse<T>> {
  const token = supportBotToken();
  if (!token) return { ok: false, description: "no token" };
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(TG_TIMEOUT_MS),
    });
    return (await res.json().catch(() => ({
      ok: false,
      description: `HTTP ${res.status}`,
    }))) as TgResponse<T>;
  } catch (err) {
    return {
      ok: false,
      description: err instanceof Error ? err.message : String(err),
    };
  }
}

async function getBotUserId(): Promise<number | null> {
  if (cachedBotUserId) return cachedBotUserId;
  const r = await tgCall<{ id?: number }>("getMe");
  if (r.ok && r.result?.id) {
    cachedBotUserId = r.result.id;
    return cachedBotUserId;
  }
  return null;
}

async function getSupportGroupChatId(): Promise<string | null> {
  const cfg = await db.supportBotConfig.findUnique({
    where: { id: "default" },
    select: { groupChatId: true },
  });
  return cfg?.groupChatId?.trim() || process.env.SUPPORT_GROUP_CHAT_ID?.trim() || null;
}

export type TicketRecord = {
  id: string;
  number: number;
  guestChatId: string;
  guestUsername: string | null;
  guestName: string | null;
  guestPhone: string | null;
  orderId: string | null;
  orderNumber: number | null;
  groupChatId: string;
  topicId: number;
  headerMessageId: number | null;
  status: string;
  assignedByTgId: string | null;
  assignedByName: string | null;
};

export type TicketContextLink = {
  phone: string | null;
  telegramUsername: string | null;
  telegramFirstName: string | null;
  createdAt: Date;
};

export type TicketContextCustomer = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  bonusBalance: number;
  totalSpentKop: bigint;
  cardNumber: string | null;
  ordersCount: number;
  completedSpentKop: bigint;
  firstOrderAt: Date | null;
  lastOrderAt: Date | null;
};

export type TicketContextOrderLine = {
  name: string;
  qtyMilli: number;
  packedQtyMilli: number | null;
  amountKop: bigint;
};

export type TicketContextOrder = {
  id: string;
  number: number;
  status: string;
  paymentStatus: string;
  source: string;
  isDelivery: boolean;
  address: string | null;
  recipientName: string | null;
  recipientPhone: string | null;
  comment: string | null;
  totalKop: bigint;
  discountKop: bigint;
  deliveryFeeKop: bigint;
  bonusRedeemed: number;
  prepaidKop: bigint;
  createdAt: Date;
  updatedAt: Date;
  dueAt: Date | null;
  outletName: string | null;
  customerId: string | null;
  deliveryStatus: string | null;
  deliveryComment: string | null;
  lines: TicketContextOrderLine[];
  payments: {
    kind: string;
    amountKop: bigint;
    cashKop: bigint;
    cardKop: bigint;
    sbpKop: bigint;
  }[];
  review: {
    score: number;
    tags: string[];
    comment: string | null;
  } | null;
};

export type TicketContextRecentOrder = {
  id: string;
  number: number;
  status: string;
  isDelivery: boolean;
  totalKop: bigint;
  createdAt: Date;
};

export type TicketContext = {
  siteLink: TicketContextLink | null;
  customer: TicketContextCustomer | null;
  order: TicketContextOrder | null;
  recentOrders: TicketContextRecentOrder[];
};

const ORDER_CONTEXT_SELECT = {
  id: true,
  number: true,
  status: true,
  paymentStatus: true,
  source: true,
  isDelivery: true,
  deliverySimulation: true,
  address: true,
  recipientName: true,
  recipientPhone: true,
  comment: true,
  totalKop: true,
  discountKop: true,
  deliveryFeeKop: true,
  bonusRedeemed: true,
  prepaidKop: true,
  createdAt: true,
  updatedAt: true,
  dueAt: true,
  customerId: true,
  outlet: { select: { name: true } },
  delivery: { select: { status: true, comment: true } },
  lines: {
    select: { name: true, qtyMilli: true, packedQtyMilli: true, amountKop: true },
  },
  payments: {
    select: { kind: true, amountKop: true, cashKop: true, cardKop: true, sbpKop: true },
  },
  review: {
    select: { score: true, tags: true, comment: true },
  },
} as const;

async function fetchOrderContext(
  orderId: string | null,
  orderNumber: number | null,
): Promise<TicketContextOrder | null> {
  const row = orderId
    ? await db.order.findUnique({ where: { id: orderId }, select: ORDER_CONTEXT_SELECT })
    : orderNumber
      ? await db.order.findUnique({ where: { number: orderNumber }, select: ORDER_CONTEXT_SELECT })
      : null;
  if (!row || row.deliverySimulation) return null;
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    paymentStatus: row.paymentStatus,
    source: row.source,
    isDelivery: row.isDelivery,
    address: row.address,
    recipientName: row.recipientName,
    recipientPhone: row.recipientPhone,
    comment: row.comment,
    totalKop: row.totalKop,
    discountKop: row.discountKop,
    deliveryFeeKop: row.deliveryFeeKop,
    bonusRedeemed: row.bonusRedeemed,
    prepaidKop: row.prepaidKop,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    dueAt: row.dueAt,
    outletName: row.outlet?.name ?? null,
    customerId: row.customerId,
    deliveryStatus: row.delivery?.status ?? null,
    deliveryComment: row.delivery?.comment ?? null,
    lines: row.lines,
    payments: row.payments,
    review: row.review,
  };
}

async function findCustomerByPhone(phone: string | null | undefined) {
  const digits = normalizePhoneDigits(phone);
  if (!digits) return null;
  const tail = digits.slice(-10);
  const candidates = await db.customer.findMany({
    where: {
      OR: [
        { phone: { contains: tail } },
        { phone: { contains: tail.slice(-7) } },
      ],
    },
    select: {
      id: true,
      name: true,
      phone: true,
      email: true,
      bonusBalance: true,
      totalSpentKop: true,
      storefront: { select: { cardNumber: true } },
    },
    take: 15,
  });
  return candidates.find((c) => samePhone(c.phone, phone)) ?? null;
}

async function loadCustomerStats(customer: {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  bonusBalance: number;
  totalSpentKop: bigint;
  storefront: { cardNumber: string } | null;
}): Promise<TicketContextCustomer> {
  const [allAgg, doneAgg] = await Promise.all([
    db.order.aggregate({
      where: { customerId: customer.id, deliverySimulation: false },
      _count: { _all: true },
      _min: { createdAt: true },
      _max: { createdAt: true },
    }),
    db.order.aggregate({
      where: { customerId: customer.id, status: "DONE", deliverySimulation: false },
      _sum: { totalKop: true },
    }),
  ]);
  return {
    id: customer.id,
    name: customer.name,
    phone: customer.phone,
    email: customer.email,
    bonusBalance: customer.bonusBalance,
    totalSpentKop: customer.totalSpentKop,
    cardNumber: customer.storefront?.cardNumber ?? null,
    ordersCount: allAgg._count._all,
    completedSpentKop: doneAgg._sum.totalKop ?? customer.totalSpentKop,
    firstOrderAt: allAgg._min.createdAt ?? null,
    lastOrderAt: allAgg._max.createdAt ?? null,
  };
}

export async function loadTicketContext(
  ticket: Pick<TicketRecord, "guestChatId" | "guestPhone" | "orderId" | "orderNumber">,
): Promise<TicketContext> {
  let siteLink: TicketContextLink | null = null;
  let order: TicketContextOrder | null = null;
  let customer: TicketContextCustomer | null = null;
  let recentOrders: TicketContextRecentOrder[] = [];

  try {
    const linkRow = await db.siteTelegramLink.findUnique({
      where: { telegramChatId: ticket.guestChatId },
      select: {
        phone: true,
        telegramUsername: true,
        telegramFirstName: true,
        createdAt: true,
      },
    });
    if (linkRow) {
      siteLink = linkRow;
    } else if (ticket.guestPhone) {
      const digits = normalizePhoneDigits(ticket.guestPhone);
      if (digits) {
        const byPhone = await db.siteTelegramLink.findFirst({
          where: { phone: { contains: digits.slice(-10) } },
          select: {
            phone: true,
            telegramUsername: true,
            telegramFirstName: true,
            createdAt: true,
          },
        });
        if (byPhone && samePhone(byPhone.phone, ticket.guestPhone)) {
          siteLink = byPhone;
        }
      }
    }
  } catch (err) {
    console.warn("[support-bot] loadTicketContext siteLink failed:", err instanceof Error ? err.message : err);
  }

  try {
    order = await fetchOrderContext(ticket.orderId, ticket.orderNumber);
  } catch (err) {
    console.warn("[support-bot] loadTicketContext order failed:", err instanceof Error ? err.message : err);
  }

  try {
    let rawCustomer: {
      id: string;
      name: string;
      phone: string | null;
      email: string | null;
      bonusBalance: number;
      totalSpentKop: bigint;
      storefront: { cardNumber: string } | null;
    } | null = null;

    if (order?.customerId) {
      rawCustomer = await db.customer.findUnique({
        where: { id: order.customerId },
        select: {
          id: true,
          name: true,
          phone: true,
          email: true,
          bonusBalance: true,
          totalSpentKop: true,
          storefront: { select: { cardNumber: true } },
        },
      });
    }
    if (!rawCustomer) {
      const lookupPhone = ticket.guestPhone ?? siteLink?.phone ?? order?.recipientPhone ?? null;
      rawCustomer = await findCustomerByPhone(lookupPhone);
    }
    if (rawCustomer) {
      customer = await loadCustomerStats(rawCustomer);
    }
  } catch (err) {
    console.warn("[support-bot] loadTicketContext customer failed:", err instanceof Error ? err.message : err);
  }

  if (!order) {
    try {
      const lookupPhone = siteLink?.phone ?? ticket.guestPhone ?? customer?.phone ?? null;
      const digits = normalizePhoneDigits(lookupPhone);
      const orClauses: Record<string, unknown>[] = [];
      if (customer?.id) orClauses.push({ customerId: customer.id });
      if (digits) orClauses.push({ recipientPhone: { contains: digits.slice(-10) } });

      if (orClauses.length > 0) {
        const candidates = await db.order.findMany({
          where: {
            deliverySimulation: false,
            OR: orClauses,
          },
          select: {
            id: true,
            number: true,
            status: true,
            isDelivery: true,
            totalKop: true,
            createdAt: true,
            customerId: true,
            recipientPhone: true,
          },
          orderBy: { createdAt: "desc" },
          take: 10,
        });

        recentOrders = candidates
          .filter(
            (o) =>
              (customer?.id && o.customerId === customer.id) ||
              samePhone(o.recipientPhone, lookupPhone),
          )
          .slice(0, 3)
          .map(({ id, number, status, isDelivery, totalKop, createdAt }) => ({
            id,
            number,
            status,
            isDelivery,
            totalKop,
            createdAt,
          }));
      }
    } catch (err) {
      console.warn("[support-bot] loadTicketContext recentOrders failed:", err instanceof Error ? err.message : err);
    }
  }

  return { siteLink, customer, order, recentOrders };
}

function summarizePaymentMethods(order: TicketContextOrder): string {
  const statusLabel =
    ORDER_PAYMENT_LABELS[order.paymentStatus as keyof typeof ORDER_PAYMENT_LABELS] ??
    order.paymentStatus;
  if (!order.payments.length) {
    return order.prepaidKop > BigInt(0)
      ? `${statusLabel} (предоплата ${rub(order.prepaidKop)})`
      : statusLabel;
  }
  const methods = new Set<string>();
  for (const p of order.payments) {
    if (p.cashKop > BigInt(0)) methods.add("Наличные");
    if (p.sbpKop > BigInt(0)) methods.add("СБП");
    if (p.cardKop > p.sbpKop) methods.add("Карта");
  }
  const methodStr = methods.size ? ` · ${[...methods].join(" + ")}` : "";
  return `${statusLabel}${methodStr}`;
}

function profilesDiffer(
  ticket: Pick<TicketRecord, "guestName" | "guestUsername" | "guestPhone">,
  ctx: TicketContext,
): boolean {
  if (!ctx.customer) return false;
  const tgPhone = ctx.siteLink?.phone ?? ticket.guestPhone;
  if (tgPhone && ctx.customer.phone && !samePhone(tgPhone, ctx.customer.phone)) {
    return true;
  }
  const tgName = (ticket.guestName || ctx.siteLink?.telegramFirstName || "").trim().toLowerCase();
  const custName = ctx.customer.name.trim().toLowerCase();
  if (tgName && custName && !samePhone(tgPhone, ctx.customer.phone) && tgName !== custName) {
    return true;
  }
  return false;
}

function fitTelegramHtml(lines: string[], maxLen = TG_MAX_HTML_LEN): string {
  const joined = lines.join("\n");
  if (joined.length <= maxLen) return joined;

  // Укорачиваем сначала длинные строки комментариев и состава, сохраняя целые HTML-теги.
  const copy = [...lines];
  const footer = copy.pop() ?? "";
  while (copy.join("\n").length + footer.length + 2 > maxLen && copy.length > 3) {
    // Ищем самую длинную строку без ссылок и тегов в середине (например, позицию состава или комментарий)
    const idx = copy.findIndex((l) => l.startsWith("• ") || l.startsWith("Комментарий"));
    if (idx !== -1) {
      copy.splice(idx, 1);
    } else {
      copy.pop();
    }
  }
  const trimmed = [...copy, "…", footer].join("\n");
  if (trimmed.length <= maxLen) return trimmed;
  // Последний рубеж: убрать теги и обрезать, чтобы не сломать HTML-разметку Telegram.
  return trimmed.replace(/<[^>]+>/g, "").slice(0, maxLen - 1) + "…";
}

export function formatTicketHeaderText(
  ticket: TicketRecord,
  ctx?: TicketContext | null,
  appUrl?: string,
): string {
  const baseUrl = (appUrl ?? getSupportOsBaseUrl()).replace(/\/+$/, "");
  const lines: string[] = [`<b>Обращение #${ticket.number}</b>`];

  if (ticket.status === "CLOSED") {
    const by = ticket.assignedByName ? ` · ${esc(ticket.assignedByName)}` : "";
    lines.push(`Статус: <b>Закрыто</b>${by}`);
  } else if (ticket.status === "IN_PROGRESS") {
    const by = ticket.assignedByName ? esc(ticket.assignedByName) : "сотрудник";
    lines.push(`Статус: <b>В работе: ${by}</b>`);
  } else {
    lines.push("Статус: <b>Новое</b>");
  }

  const tgUsername = ticket.guestUsername || ctx?.siteLink?.telegramUsername || null;
  const tgName = ticket.guestName || ctx?.siteLink?.telegramFirstName || null;
  const tgPhone = ctx?.siteLink?.phone ?? ticket.guestPhone ?? null;

  const tgParts: string[] = [];
  if (tgName) tgParts.push(esc(tgName));
  if (tgUsername) tgParts.push(tgName ? `(@${esc(tgUsername)})` : `@${esc(tgUsername)}`);
  if (!tgParts.length) tgParts.push("Гость");
  if (tgPhone) tgParts.push(`· ${esc(tgPhone)}`);

  const customer = ctx?.customer ?? null;
  if (customer) {
    if (profilesDiffer(ticket, ctx!)) {
      lines.push(`Пишет в TG: ${tgParts.join(" ")}`);
      const custParts = [`<b>${esc(customer.name)}</b>`];
      if (customer.phone) custParts.push(`· ${esc(customer.phone)}`);
      if (customer.email) custParts.push(`· ${esc(customer.email)}`);
      lines.push(`Профиль заказа: ${custParts.join(" ")}`);
    } else {
      const merged: string[] = [`<b>${esc(customer.name)}</b>`];
      if (tgUsername) merged.push(`(@${esc(tgUsername)})`);
      const phone = customer.phone ?? tgPhone;
      if (phone) merged.push(`· ${esc(phone)}`);
      if (customer.email) merged.push(`· ${esc(customer.email)}`);
      lines.push(`Гость: ${merged.join(" ")}`);
    }

    const tier = loyaltyTierLabel(customer.totalSpentKop);
    const cardSuffix = customer.cardNumber ? ` (${esc(customer.cardNumber)})` : "";
    const ltv = customer.completedSpentKop > BigInt(0) ? customer.completedSpentKop : customer.totalSpentKop;
    lines.push(
      `Карта: ${tier}${cardSuffix} · Бонусы: ${customer.bonusBalance} ₽ · Заказов: ${customer.ordersCount} (выкуплено ${rub(ltv)})`,
    );
    if (customer.firstOrderAt && customer.lastOrderAt) {
      const first = formatMskDate(customer.firstOrderAt);
      const last = formatMskDate(customer.lastOrderAt);
      lines.push(first === last ? `Заказ от ${first}` : `Заказы: первый ${first}, последний ${last}`);
    }
  } else {
    lines.push(`Гость: ${tgParts.join(" ")}`);
  }

  if (ctx?.siteLink) {
    lines.push(
      `TG привязан: ${formatMskDate(ctx.siteLink.createdAt)}${ctx.siteLink.phone ? ` (${esc(ctx.siteLink.phone)})` : ""}`,
    );
  }

  const order = ctx?.order ?? null;
  if (order) {
    const matched = samePhone(tgPhone, order.recipientPhone ?? customer?.phone);
    const phoneNote = matched ? "телефон совпадает" : "проверить владельца";
    lines.push("");
    lines.push(
      `Заказ <a href="${baseUrl}/orders/${order.id}"><b>№${order.number}</b></a> · ${esc(orderStatusLabel(order.status, order.isDelivery))} (${phoneNote})`,
    );
    lines.push(
      `Создан: ${formatMskDateTime(order.createdAt)} MSK · Обновлён: ${formatMskDateTime(order.updatedAt)} MSK`,
    );
    const fulfillment = order.isDelivery ? "Доставка" : "Самовывоз";
    const outletPart = order.outletName ? `Точка: ${esc(order.outletName)} · ` : "";
    lines.push(`${outletPart}${fulfillment}`);
    if (order.isDelivery && order.address) {
      lines.push(`Адрес: ${esc(truncateText(order.address, 180))}`);
    }
    if (order.deliveryComment) {
      lines.push(`Доставка: ${esc(truncateText(order.deliveryComment, 160))}`);
    }
    if (order.comment) {
      lines.push(`Комментарий гостя: ${esc(truncateText(order.comment, 180))}`);
    }

    if (order.lines.length > 0) {
      lines.push("Состав:");
      const visible = order.lines.slice(0, 8);
      for (const l of visible) {
        const qty = formatLineQty(l.packedQtyMilli ?? l.qtyMilli);
        lines.push(`• ${esc(truncateText(l.name, 70))} × ${qty}`);
      }
      if (order.lines.length > 8) {
        lines.push(`• …и ещё ${order.lines.length - 8}`);
      }
    }

    const totalParts = [`Итого: <b>${rub(order.totalKop)}</b>`];
    if (order.discountKop > BigInt(0)) totalParts.push(`скидка ${rub(order.discountKop)}`);
    if (order.bonusRedeemed > 0) totalParts.push(`бонусами ${order.bonusRedeemed} ₽`);
    if (order.deliveryFeeKop > BigInt(0)) totalParts.push(`доставка ${rub(order.deliveryFeeKop)}`);
    lines.push(totalParts.join(" · "));
    lines.push(`Оплата: ${esc(summarizePaymentMethods(order))}`);

    if (order.review) {
      const score = Math.max(1, Math.min(5, order.review.score));
      const stars = "★".repeat(score) + "☆".repeat(5 - score);
      const tags = order.review.tags.length ? ` · ${esc(order.review.tags.join(", "))}` : "";
      const comment = order.review.comment ? ` — «${esc(truncateText(order.review.comment, 140))}»` : "";
      lines.push(`Отзыв: ${stars} (${score}/5)${tags}${comment}`);
    }
  } else if (ticket.orderNumber) {
    lines.push("");
    lines.push(`Заказ <b>№${ticket.orderNumber}</b> (не найден в ОС)`);
  } else {
    lines.push("");
    const recent = ctx?.recentOrders ?? [];
    if (recent.length > 0) {
      lines.push("Последние заказы гостя:");
      for (const ro of recent.slice(0, 3)) {
        lines.push(
          `• №${ro.number} · ${esc(orderStatusLabel(ro.status, ro.isDelivery))} · ${rub(ro.totalKop)} · ${formatMskDateTime(ro.createdAt)} MSK — <a href="${baseUrl}/orders/${ro.id}">открыть</a>`,
        );
      }
    }
    lines.push("Привязать к заказу: <code>/order N</code>");
  }

  lines.push(
    "",
    "<i>Ответы в этой ветке уходят гостю. Сообщения с ! в начале — внутренние заметки. Команды: /order N, /info, /close.</i>",
  );
  return fitTelegramHtml(lines);
}

type InlineButton =
  | { text: string; callback_data: string }
  | { text: string; url: string };

export function buildHeaderKeyboard(
  ticket: Pick<TicketRecord, "id" | "status" | "guestPhone" | "guestName">,
  ctx?: TicketContext | null,
  appUrl?: string,
) {
  const baseUrl = (appUrl ?? getSupportOsBaseUrl()).replace(/\/+$/, "");
  const rows: InlineButton[][] = [];

  if (ticket.status === "CLOSED") {
    rows.push([
      { text: "Открыть снова", callback_data: `sup:reopen:${ticket.id}` },
      { text: "Обновить", callback_data: `sup:refresh:${ticket.id}` },
    ]);
  } else {
    const claimLabel = ticket.status === "IN_PROGRESS" ? "Перехватить" : "Взять в работу";
    rows.push([
      { text: claimLabel, callback_data: `sup:claim:${ticket.id}` },
      { text: "Закрыть", callback_data: `sup:close:${ticket.id}` },
      { text: "Обновить", callback_data: `sup:refresh:${ticket.id}` },
    ]);
  }

  const linkRow: InlineButton[] = [];
  if (ctx?.order) {
    linkRow.push({
      text: `Открыть заказ №${ctx.order.number}`,
      url: `${baseUrl}/orders/${ctx.order.id}`,
    });
  }

  const customerQuery =
    ctx?.customer?.phone ||
    ctx?.customer?.name ||
    ctx?.siteLink?.phone ||
    ticket.guestPhone ||
    ticket.guestName ||
    null;
  if (customerQuery) {
    linkRow.push({
      text: "Профиль клиента",
      url: `${baseUrl}/customers?q=${encodeURIComponent(customerQuery)}`,
    });
  }

  if (linkRow.length > 0) {
    rows.push(linkRow);
  }

  rows.push([{ text: "Все обращения", url: `${baseUrl}/support` }]);

  return { inline_keyboard: rows };
}

async function refreshTicketHeader(ticket: TicketRecord): Promise<void> {
  const ctx = await loadTicketContext(ticket);
  const text = formatTicketHeaderText(ticket, ctx);
  const reply_markup = buildHeaderKeyboard(ticket, ctx);

  if (!ticket.headerMessageId) {
    const sent = await tgCall<{ message_id?: number }>("sendMessage", {
      chat_id: ticket.groupChatId,
      message_thread_id: ticket.topicId,
      text,
      parse_mode: "HTML",
      reply_markup,
      link_preview_options: { is_disabled: true },
    });
    if (sent.ok && sent.result?.message_id) {
      await db.supportTicket.update({
        where: { id: ticket.id },
        data: { headerMessageId: sent.result.message_id },
      });
    }
    return;
  }

  const r = await tgCall("editMessageText", {
    chat_id: ticket.groupChatId,
    message_id: ticket.headerMessageId,
    text,
    parse_mode: "HTML",
    reply_markup,
    link_preview_options: { is_disabled: true },
  });
  if (!r.ok && !/message is not modified/i.test(r.description ?? "")) {
    console.warn("[support-bot] editMessageText header failed:", r.description);
  }
}

async function createTicketAndForward(msg: TgMessage, groupChatId: string): Promise<void> {
  const guestChatId = String(msg.chat.id);
  const guestName = [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(" ").trim() || null;
  const guestUsername = msg.from?.username?.trim() || null;

  const [siteLink, guestState] = await Promise.all([
    db.siteTelegramLink.findUnique({
      where: { telegramChatId: guestChatId },
      select: { phone: true },
    }),
    db.supportGuestState.findUnique({
      where: { guestChatId },
      select: { pendingOrderNumber: true },
    }),
  ]);

  const guestPhone = siteLink?.phone ?? null;
  const pendingOrderNumber = guestState?.pendingOrderNumber ?? null;
  const order = pendingOrderNumber ? await fetchOrderContext(null, pendingOrderNumber) : null;

  const topicTitle = buildTopicTitle({
    orderNumber: order?.number ?? pendingOrderNumber,
    guestName,
    guestUsername,
  });

  const topicRes = await tgCall<{ message_thread_id?: number }>("createForumTopic", {
    chat_id: groupChatId,
    name: topicTitle,
  });
  const topicId = topicRes.result?.message_thread_id;
  if (!topicRes.ok || !topicId) {
    console.warn("[support-bot] createForumTopic failed:", topicRes.description);
    await tgCall("sendMessage", {
      chat_id: guestChatId,
      text: "Не удалось открыть обращение прямо сейчас — попробуйте повторить сообщение через минуту.",
    });
    return;
  }

  const ticket = await db.supportTicket.create({
    data: {
      guestChatId,
      guestUsername,
      guestName,
      guestPhone,
      orderId: order?.id ?? null,
      orderNumber: order?.number ?? pendingOrderNumber,
      groupChatId,
      topicId,
      status: "OPEN",
    },
  });

  const ctx = await loadTicketContext(ticket);
  const headerText = formatTicketHeaderText(ticket, ctx);
  const headerRes = await tgCall<{ message_id?: number }>("sendMessage", {
    chat_id: groupChatId,
    message_thread_id: topicId,
    text: headerText,
    parse_mode: "HTML",
    reply_markup: buildHeaderKeyboard(ticket, ctx),
    link_preview_options: { is_disabled: true },
  });

  if (headerRes.ok && headerRes.result?.message_id) {
    await db.supportTicket.update({
      where: { id: ticket.id },
      data: { headerMessageId: headerRes.result.message_id },
    });
  }

  if (pendingOrderNumber !== null) {
    await db.supportGuestState
      .update({
        where: { guestChatId },
        data: { pendingOrderNumber: null },
      })
      .catch(() => undefined);
  }

  const copyRes = await tgCall("copyMessage", {
    chat_id: groupChatId,
    message_thread_id: topicId,
    from_chat_id: msg.chat.id,
    message_id: msg.message_id,
  });
  if (!copyRes.ok) {
    console.warn("[support-bot] copyMessage to new topic failed:", copyRes.description);
  }

  await tgCall("sendMessage", {
    chat_id: guestChatId,
    text: `Обращение <b>#${ticket.number}</b> открыто — сотрудник скоро подключится и ответит прямо сюда.`,
    parse_mode: "HTML",
  });
}

async function handlePrivateMessage(msg: TgMessage): Promise<void> {
  if (msg.from?.is_bot) return;
  const guestChatId = String(msg.chat.id);

  const startOrderNumber = parseStartOrderNumber(msg.text);
  if (startOrderNumber) {
    await db.supportGuestState.upsert({
      where: { guestChatId },
      create: { guestChatId, pendingOrderNumber: startOrderNumber },
      update: { pendingOrderNumber: startOrderNumber },
    });
    await tgCall("sendMessage", {
      chat_id: guestChatId,
      text:
        `Здравствуйте! Вы пишете в поддержку <b>ладно.</b> по заказу <b>№${startOrderNumber}</b>.\n` +
        "Опишите проблему (можно прикрепить фото, голос или файл) — сотрудник подключится прямо здесь.",
      parse_mode: "HTML",
    });
    return;
  }

  if (isStartCommand(msg.text)) {
    await tgCall("sendMessage", {
      chat_id: guestChatId,
      text:
        "Здравствуйте! Это поддержка <b>ладно.</b> Напишите ваш вопрос (можно прикрепить фото, голос или файл) — мы откроем обращение, и сотрудник ответит прямо сюда.",
      parse_mode: "HTML",
    });
    return;
  }

  const groupChatId = await getSupportGroupChatId();
  if (!groupChatId) {
    await tgCall("sendMessage", {
      chat_id: guestChatId,
      text: "Поддержка сейчас настраивается — попробуйте написать чуть позже.",
    });
    return;
  }

  const activeTicket = await db.supportTicket.findFirst({
    where: {
      guestChatId,
      status: { in: ["OPEN", "IN_PROGRESS"] },
    },
    orderBy: { createdAt: "desc" },
  });

  if (!activeTicket) {
    await createTicketAndForward(msg, groupChatId);
    return;
  }

  const copyRes = await tgCall("copyMessage", {
    chat_id: activeTicket.groupChatId,
    message_thread_id: activeTicket.topicId,
    from_chat_id: msg.chat.id,
    message_id: msg.message_id,
  });

  if (copyRes.ok) return;

  const desc = copyRes.description ?? "";
  if (/TOPIC_CLOSED/i.test(desc)) {
    await tgCall("reopenForumTopic", {
      chat_id: activeTicket.groupChatId,
      message_thread_id: activeTicket.topicId,
    });
    const retryRes = await tgCall("copyMessage", {
      chat_id: activeTicket.groupChatId,
      message_thread_id: activeTicket.topicId,
      from_chat_id: msg.chat.id,
      message_id: msg.message_id,
    });
    if (retryRes.ok) return;
  }

  if (/message thread not found|TOPIC_DELETED|TOPIC_ID_INVALID|TOPIC_CLOSED/i.test(desc)) {
    await db.supportTicket.update({
      where: { id: activeTicket.id },
      data: { status: "CLOSED", closedAt: new Date() },
    });
    await createTicketAndForward(msg, groupChatId);
    return;
  }

  console.warn("[support-bot] copyMessage to active topic failed:", desc);
}

async function handleBindSupport(msg: TgMessage): Promise<void> {
  const replyBase: Record<string, unknown> = {
    chat_id: msg.chat.id,
    ...(msg.message_thread_id ? { message_thread_id: msg.message_thread_id } : {}),
  };

  if (msg.chat.type !== "supergroup") {
    await tgCall("sendMessage", {
      ...replyBase,
      text: "Включите «Темы» в настройках группы (группа станет супергруппой) и повторите /bind_support.",
    });
    return;
  }

  if (!msg.from?.id) return;

  const memberRes = await tgCall<{ status?: string }>("getChatMember", {
    chat_id: msg.chat.id,
    user_id: msg.from.id,
  });
  const memberStatus = memberRes.result?.status;
  if (!memberRes.ok || (memberStatus !== "creator" && memberStatus !== "administrator")) {
    await tgCall("sendMessage", {
      ...replyBase,
      text: "Привязать группу поддержки может только администратор группы.",
    });
    return;
  }

  const chatRes = await tgCall<{ is_forum?: boolean; title?: string }>("getChat", {
    chat_id: msg.chat.id,
  });
  if (!chatRes.ok || !chatRes.result?.is_forum) {
    await tgCall("sendMessage", {
      ...replyBase,
      text: "Включите «Темы» в настройках группы и повторите /bind_support.",
    });
    return;
  }

  const botId = await getBotUserId();
  if (botId) {
    const botMember = await tgCall<{ status?: string; can_manage_topics?: boolean }>(
      "getChatMember",
      {
        chat_id: msg.chat.id,
        user_id: botId,
      },
    );
    if (
      !botMember.ok ||
      botMember.result?.status !== "administrator" ||
      !botMember.result?.can_manage_topics
    ) {
      await tgCall("sendMessage", {
        ...replyBase,
        text: "Назначьте бота администратором группы с правом «Управление темами» и повторите /bind_support.",
      });
      return;
    }
  }

  const boundByName = formatTgUserName(msg.from);
  const groupTitle = chatRes.result?.title ?? msg.chat.title ?? null;

  await db.supportBotConfig.upsert({
    where: { id: "default" },
    create: {
      id: "default",
      groupChatId: String(msg.chat.id),
      groupTitle,
      boundByTgId: String(msg.from.id),
      boundByName,
      boundAt: new Date(),
    },
    update: {
      groupChatId: String(msg.chat.id),
      groupTitle,
      boundByTgId: String(msg.from.id),
      boundByName,
      boundAt: new Date(),
    },
  });

  await tgCall("sendMessage", {
    ...replyBase,
    text: "Готово! Группа привязана к поддержке <b>ладно.</b> Новые обращения гостей будут открываться здесь отдельными темами.",
    parse_mode: "HTML",
  });
}

async function closeTicket(
  ticket: TicketRecord,
  staffTgId: string,
  staffName: string,
): Promise<TicketRecord> {
  const updated = await db.supportTicket.update({
    where: { id: ticket.id },
    data: {
      status: "CLOSED",
      closedAt: new Date(),
      assignedByTgId: ticket.assignedByTgId ?? staffTgId,
      assignedByName: ticket.assignedByName ?? staffName,
    },
  });

  await refreshTicketHeader(updated);
  await tgCall("closeForumTopic", {
    chat_id: updated.groupChatId,
    message_thread_id: updated.topicId,
  });
  await tgCall("sendMessage", {
    chat_id: updated.guestChatId,
    text: `Обращение <b>#${updated.number}</b> закрыто. Если появятся новые вопросы — просто напишите сюда снова.`,
    parse_mode: "HTML",
  });
  return updated;
}

async function handleOrderBindCommand(ticket: TicketRecord, orderNumber: number): Promise<void> {
  const order = await fetchOrderContext(null, orderNumber);
  if (!order) {
    await tgCall("sendMessage", {
      chat_id: ticket.groupChatId,
      message_thread_id: ticket.topicId,
      text: `Заказ <b>№${orderNumber}</b> не найден в ОС. Проверьте номер и попробуйте снова.`,
      parse_mode: "HTML",
    });
    return;
  }

  const updated = await db.supportTicket.update({
    where: { id: ticket.id },
    data: {
      orderId: order.id,
      orderNumber: order.number,
    },
  });

  const newTitle = buildTopicTitle({
    orderNumber: order.number,
    guestName: updated.guestName,
    guestUsername: updated.guestUsername,
  });
  await tgCall("editForumTopic", {
    chat_id: updated.groupChatId,
    message_thread_id: updated.topicId,
    name: newTitle,
  });

  await refreshTicketHeader(updated);
  await tgCall("sendMessage", {
    chat_id: updated.groupChatId,
    message_thread_id: updated.topicId,
    text: `Привязано к заказу <b>№${order.number}</b>. Карточка обращения обновлена.`,
    parse_mode: "HTML",
  });
}

async function handleGroupMessage(msg: TgMessage): Promise<void> {
  if (msg.from?.is_bot) return;

  if (isBindSupportCommand(msg.text)) {
    await handleBindSupport(msg);
    return;
  }

  if (!msg.message_thread_id || isServiceMessage(msg)) return;

  const groupChatId = await getSupportGroupChatId();
  if (!groupChatId || String(msg.chat.id) !== groupChatId) return;

  const ticket = await db.supportTicket.findUnique({
    where: {
      groupChatId_topicId: {
        groupChatId,
        topicId: msg.message_thread_id,
      },
    },
  });
  if (!ticket) return;

  if (isInternalNote(msg.text, msg.caption)) {
    return;
  }

  if (isCloseCommand(msg.text)) {
    if (ticket.status !== "CLOSED") {
      await closeTicket(ticket, String(msg.from?.id ?? ""), formatTgUserName(msg.from));
    }
    return;
  }

  const bindOrderNumber = parseOrderBindCommand(msg.text);
  if (bindOrderNumber !== null) {
    await handleOrderBindCommand(ticket, bindOrderNumber);
    return;
  }

  if (isInfoCommand(msg.text)) {
    await refreshTicketHeader(ticket);
    return;
  }

  if (isAnySlashCommand(msg.text)) {
    return;
  }

  if (ticket.status === "CLOSED") {
    await tgCall("sendMessage", {
      chat_id: groupChatId,
      message_thread_id: ticket.topicId,
      text: "Обращение закрыто. Нажмите «Открыть снова» в шапке темы, чтобы ответить гостю.",
    });
    return;
  }

  const copyRes = await tgCall("copyMessage", {
    chat_id: ticket.guestChatId,
    from_chat_id: msg.chat.id,
    message_id: msg.message_id,
  });
  if (!copyRes.ok) {
    await tgCall("sendMessage", {
      chat_id: groupChatId,
      message_thread_id: ticket.topicId,
      text: `⚠️ Не удалось доставить сообщение гостю (${esc(copyRes.description || "ошибка Telegram")}). Возможно, гость заблокировал бота.`,
      parse_mode: "HTML",
    });
    return;
  }

  if (ticket.status === "OPEN") {
    const updated = await db.supportTicket.update({
      where: { id: ticket.id },
      data: {
        status: "IN_PROGRESS",
        assignedByTgId: msg.from?.id ? String(msg.from.id) : null,
        assignedByName: formatTgUserName(msg.from),
      },
    });
    await refreshTicketHeader(updated);
  }
}

async function handleCallbackQuery(cb: TgCallbackQuery): Promise<void> {
  const data = cb.data ?? "";
  if (data.startsWith("job:")) {
    await handleJobsGroupCallback(cb, "support");
    return;
  }
  const match = data.match(/^sup:(claim|close|reopen|refresh):([A-Za-z0-9_-]+)$/);
  if (!match) return;

  const [, action, ticketId] = match;
  const groupChatId = await getSupportGroupChatId();
  const msgChatId = cb.message?.chat?.id ? String(cb.message.chat.id) : null;

  if (!groupChatId || !msgChatId || msgChatId !== groupChatId) {
    await tgCall("answerCallbackQuery", {
      callback_query_id: cb.id,
      text: "Действие недоступно в этом чате",
    });
    return;
  }

  const ticket = await db.supportTicket.findUnique({ where: { id: ticketId } });
  if (!ticket || ticket.groupChatId !== groupChatId) {
    await tgCall("answerCallbackQuery", {
      callback_query_id: cb.id,
      text: "Обращение не найдено",
    });
    return;
  }

  if (action === "refresh") {
    await refreshTicketHeader(ticket);
    await tgCall("answerCallbackQuery", {
      callback_query_id: cb.id,
      text: "Карточка обновлена",
    });
    return;
  }

  const staffTgId = String(cb.from.id);
  const staffName = formatTgUserName(cb.from);

  if (action === "claim") {
    const updated = await db.supportTicket.update({
      where: { id: ticket.id },
      data: {
        status: "IN_PROGRESS",
        assignedByTgId: staffTgId,
        assignedByName: staffName,
        closedAt: null,
      },
    });
    await refreshTicketHeader(updated);
    await tgCall("answerCallbackQuery", {
      callback_query_id: cb.id,
      text: "Взято в работу",
    });
    return;
  }

  if (action === "close") {
    if (ticket.status !== "CLOSED") {
      await closeTicket(ticket, staffTgId, staffName);
    }
    await tgCall("answerCallbackQuery", {
      callback_query_id: cb.id,
      text: "Обращение закрыто",
    });
    return;
  }

  if (action === "reopen") {
    const updated = await db.supportTicket.update({
      where: { id: ticket.id },
      data: {
        status: "IN_PROGRESS",
        closedAt: null,
        assignedByTgId: staffTgId,
        assignedByName: staffName,
      },
    });
    await tgCall("reopenForumTopic", {
      chat_id: updated.groupChatId,
      message_thread_id: updated.topicId,
    });
    await refreshTicketHeader(updated);
    await tgCall("answerCallbackQuery", {
      callback_query_id: cb.id,
      text: "Обращение открыто снова",
    });
  }
}

export async function handleSupportTelegramWebhook(rawUpdate: unknown): Promise<void> {
  if (!rawUpdate || typeof rawUpdate !== "object") return;
  const update = rawUpdate as TgUpdate;

  if (update.callback_query) {
    await handleCallbackQuery(update.callback_query);
    return;
  }

  const msg = update.message;
  if (!msg || !msg.chat) return;

  if (msg.chat.type === "private") {
    await handlePrivateMessage(msg);
  } else if (msg.chat.type === "supergroup" || msg.chat.type === "group") {
    await handleGroupMessage(msg);
  }
}
