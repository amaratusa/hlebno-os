import { createHash, timingSafeEqual } from "node:crypto";
import { db } from "@/server/db";
import { orderStatusLabel } from "@/server/site/telegram-order-status";

/**
 * Многопользовательская поддержка гостей через @ladno_support_agent
 * и закрытую Telegram-супергруппу с включёнными темами (Forum Topics).
 */

const TG_TIMEOUT_MS = 6000;

let cachedBotUserId: number | null = null;

function supportBotToken(): string | null {
  return (
    process.env.SITE_SUPPORT_TG_BOT_TOKEN?.trim() ||
    process.env.LADNO_SUPPORT_TG_BOT_TOKEN?.trim() ||
    null
  );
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

function rub(kop: bigint): string {
  const v = Number(kop) / 100;
  return v.toLocaleString("ru-RU", { maximumFractionDigits: 2 }).replace(/\u00a0/g, " ") + " ₽";
}

function normalizePhoneDigits(raw: string | null | undefined): string | null {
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

type OrderSummary = {
  id: string;
  number: number;
  status: string;
  isDelivery: boolean;
  totalKop: bigint;
  recipientPhone: string | null;
};

type TicketRecord = {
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

function formatTicketHeaderText(ticket: TicketRecord, order?: OrderSummary | null): string {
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

  const guestParts: string[] = [];
  if (ticket.guestName) guestParts.push(esc(ticket.guestName));
  if (ticket.guestUsername) {
    guestParts.push(ticket.guestName ? `(@${esc(ticket.guestUsername)})` : `@${esc(ticket.guestUsername)}`);
  }
  if (!guestParts.length) guestParts.push("Гость");
  if (ticket.guestPhone) guestParts.push(`· ${esc(ticket.guestPhone)}`);
  lines.push(`Гость: ${guestParts.join(" ")}`);

  if (order) {
    const matched = samePhone(ticket.guestPhone, order.recipientPhone);
    const phoneNote = matched ? "(телефон привязан)" : "(проверить владельца)";
    lines.push(
      `Заказ <b>№${order.number}</b> · ${esc(orderStatusLabel(order.status, order.isDelivery))} · ${rub(order.totalKop)} ${phoneNote}`,
    );
  } else if (ticket.orderNumber) {
    lines.push(`Заказ <b>№${ticket.orderNumber}</b> (не найден в ОС)`);
  }

  lines.push(
    "",
    "<i>Ответы в этой ветке уходят гостю. Сообщения с ! в начале — внутренние заметки.</i>",
  );
  return lines.join("\n");
}

function buildHeaderKeyboard(ticket: Pick<TicketRecord, "id" | "status">) {
  if (ticket.status === "CLOSED") {
    return {
      inline_keyboard: [[{ text: "Открыть снова", callback_data: `sup:reopen:${ticket.id}` }]],
    };
  }
  const claimLabel = ticket.status === "IN_PROGRESS" ? "Перехватить" : "Взять в работу";
  return {
    inline_keyboard: [
      [
        { text: claimLabel, callback_data: `sup:claim:${ticket.id}` },
        { text: "Закрыть", callback_data: `sup:close:${ticket.id}` },
      ],
    ],
  };
}

async function fetchOrderSummary(orderId: string | null, orderNumber: number | null): Promise<OrderSummary | null> {
  if (orderId) {
    const o = await db.order.findUnique({
      where: { id: orderId },
      select: { id: true, number: true, status: true, isDelivery: true, totalKop: true, recipientPhone: true, deliverySimulation: true },
    });
    if (o && !o.deliverySimulation) return o;
  }
  if (orderNumber) {
    const o = await db.order.findUnique({
      where: { number: orderNumber },
      select: { id: true, number: true, status: true, isDelivery: true, totalKop: true, recipientPhone: true, deliverySimulation: true },
    });
    if (o && !o.deliverySimulation) return o;
  }
  return null;
}

async function refreshTicketHeader(ticket: TicketRecord): Promise<void> {
  if (!ticket.headerMessageId) return;
  const order = await fetchOrderSummary(ticket.orderId, ticket.orderNumber);
  const text = formatTicketHeaderText(ticket, order);
  const reply_markup = buildHeaderKeyboard(ticket);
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
  const order = pendingOrderNumber ? await fetchOrderSummary(null, pendingOrderNumber) : null;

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

  const headerText = formatTicketHeaderText(ticket, order);
  const headerRes = await tgCall<{ message_id?: number }>("sendMessage", {
    chat_id: groupChatId,
    message_thread_id: topicId,
    text: headerText,
    parse_mode: "HTML",
    reply_markup: buildHeaderKeyboard(ticket),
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
  const match = data.match(/^sup:(claim|close|reopen):([A-Za-z0-9_-]+)$/);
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
