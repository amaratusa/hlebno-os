import { createHash, timingSafeEqual } from "node:crypto";
import { db } from "@/server/db";
import {
  BAKERY_ADDRESS,
  JOBS_BOT_USERNAME,
  formatMskInterview,
  jobExperienceLabel,
  jobScheduleLabel,
  jobSourceLabel,
  jobStartWhenLabel,
  jobStatusLabel,
  jobVacancyLabel,
  normalizeRuPhone,
  sanitizeJobSource,
  tomorrowMskAt,
} from "@/lib/jobs";
import { buildSupportTopicUrl, getSupportOsBaseUrl } from "@/server/site/support-bot";

/**
 * Telegram-бот вакансий @ladno_jobs_bot («ладно. Вакансии»).
 * - Проводит кандидата по пошаговой анкете кнопками (152-ФЗ согласие обязательно).
 * - Публикует карточку кандидата в тему «Вакансии» группы поддержки (через @ladno_support_agent
 *   или @ladno_jobs_bot, если он добавлен в группу).
 * - Обрабатывает кнопки «Позвать на собеседование» и «Отказ», отправляя кандидату ответ от @ladno_jobs_bot.
 */

const TG_TIMEOUT_MS = 8000;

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
};

type TgPhotoSize = {
  file_id: string;
  width?: number;
  height?: number;
  file_size?: number;
};

type TgDocument = {
  file_id: string;
  file_name?: string;
  mime_type?: string;
};

type TgContact = {
  phone_number: string;
  first_name?: string;
  last_name?: string;
  user_id?: number;
};

type TgMessage = {
  message_id: number;
  chat: TgChat;
  from?: TgUser;
  message_thread_id?: number;
  text?: string;
  caption?: string;
  contact?: TgContact;
  photo?: TgPhotoSize[];
  document?: TgDocument;
};

export type JobsTgCallbackQuery = {
  id: string;
  from: TgUser;
  message?: TgMessage;
  data?: string;
};

type TgUpdate = {
  update_id?: number;
  message?: TgMessage;
  callback_query?: JobsTgCallbackQuery;
};

type TgResponse<T = unknown> = {
  ok: boolean;
  description?: string;
  error_code?: number;
  result?: T;
};

type BotKind = "jobs" | "support";

function jobsBotToken(): string | null {
  return process.env.LADNO_JOBS_TG_BOT_TOKEN?.trim() || null;
}

function supportBotToken(): string | null {
  return (
    process.env.SITE_SUPPORT_TG_BOT_TOKEN?.trim() ||
    process.env.LADNO_SUPPORT_TG_BOT_TOKEN?.trim() ||
    null
  );
}

export function getJobsBotUsername(): string {
  return process.env.LADNO_JOBS_TG_BOT_USERNAME?.trim().replace(/^@/, "") || JOBS_BOT_USERNAME;
}

export function verifyJobsTelegramWebhookSecret(headerValue: string | null): boolean {
  const expected = process.env.LADNO_JOBS_TG_WEBHOOK_SECRET?.trim() || null;
  if (!expected || !headerValue) return false;
  const a = createHash("sha256").update(headerValue).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function formatTgUserName(u: TgUser | undefined): string {
  if (!u) return "Руководитель";
  const full = [u.first_name, u.last_name].filter(Boolean).join(" ").trim();
  if (full) return full;
  if (u.username) return `@${u.username}`;
  return `ID ${u.id}`;
}

async function tgCall<T = unknown>(
  bot: BotKind,
  method: string,
  payload: Record<string, unknown> = {},
): Promise<TgResponse<T>> {
  const token = bot === "jobs" ? jobsBotToken() : supportBotToken();
  if (!token) return { ok: false, description: `no ${bot} token` };
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(TG_TIMEOUT_MS),
    });
    return (await res.json()) as TgResponse<T>;
  } catch (err) {
    console.error(`[jobs-bot:${bot}] ${method} failed:`, err);
    return { ok: false, description: String(err) };
  }
}

export async function getJobsFileUrl(fileId: string): Promise<string | null> {
  const token = jobsBotToken();
  if (!token) return null;
  const res = await tgCall<{ file_path?: string }>("jobs", "getFile", { file_id: fileId });
  if (!res.ok || !res.result?.file_path) return null;
  return `https://api.telegram.org/file/bot${token}/${res.result.file_path}`;
}

function getPrivacyUrl(): string {
  return `${getSupportOsBaseUrl()}/privacy/jobs`;
}

export function parseStartSource(text: string | undefined): string | null {
  if (!text) return null;
  const match = text.trim().match(/^\/start(?:@[A-Za-z0-9_]+)?(?:\s+(\S+))?/i);
  if (!match) return null;
  return sanitizeJobSource(match[1]);
}

// ───────────────────────── Сообщения анкеты ─────────────────────────

async function sendVacancyPrompt(chatId: string, isUpdate = false): Promise<void> {
  const intro = isUpdate
    ? "Хорошо, давай обновим анкету.\n\nКакая вакансия тебе интересна?"
    : `Привет! Это пекарня <b>ладно.</b> на Парашютной, 23к2.\nАнкета займёт минуту — почти всё кнопками.\n\nКакая вакансия тебе интересна?`;

  await tgCall("jobs", "sendMessage", {
    chat_id: chatId,
    text: intro,
    parse_mode: "HTML",
    reply_markup: {
      inline_keyboard: [
        [{ text: "☕ Бариста-кассир", callback_data: "job_form:vac:BARISTA_CASHIER" }],
        [{ text: "🥐 Пекарь / помощник пекаря", callback_data: "job_form:vac:BAKER" }],
      ],
    },
  });
}

async function sendNamePrompt(chatId: string, tgFirstName?: string | null): Promise<void> {
  const inline_keyboard = tgFirstName?.trim()
    ? [[{ text: `Использовать «${tgFirstName.trim().slice(0, 40)}»`, callback_data: "job_form:name_tg" }]]
    : undefined;

  await tgCall("jobs", "sendMessage", {
    chat_id: chatId,
    text: "Как тебя зовут? Напиши имя (можно с фамилией).",
    reply_markup: inline_keyboard ? { inline_keyboard } : undefined,
  });
}

async function sendPhonePrompt(chatId: string): Promise<void> {
  await tgCall("jobs", "sendMessage", {
    chat_id: chatId,
    text: "Оставь номер телефона, чтобы мы могли позвонить.\nНажми кнопку «Поделиться контактом» ниже или просто введи номер вручную (например, +7 999 123-45-67).",
    reply_markup: {
      keyboard: [[{ text: "📱 Поделиться контактом", request_contact: true }]],
      resize_keyboard: true,
      one_time_keyboard: true,
    },
  });
}

async function sendExperiencePrompt(chatId: string): Promise<void> {
  // Сначала убираем ReplyKeyboard, если была открыта
  await tgCall("jobs", "sendMessage", {
    chat_id: chatId,
    text: "Телефон записали 👍",
    reply_markup: { remove_keyboard: true },
  });
  await tgCall("jobs", "sendMessage", {
    chat_id: chatId,
    text: "Есть опыт работы в кофейне или пекарне?",
    reply_markup: {
      inline_keyboard: [
        [{ text: "Без опыта — научим", callback_data: "job_form:exp:NONE" }],
        [{ text: "До года", callback_data: "job_form:exp:UNDER_1Y" }],
        [{ text: "Больше года", callback_data: "job_form:exp:OVER_1Y" }],
      ],
    },
  });
}

async function sendSchedulePrompt(chatId: string): Promise<void> {
  await tgCall("jobs", "sendMessage", {
    chat_id: chatId,
    text: "Какой график тебе удобнее?",
    reply_markup: {
      inline_keyboard: [
        [{ text: "2/2 утро", callback_data: "job_form:sch:TWO_TWO_MORNING" }],
        [{ text: "2/2 день", callback_data: "job_form:sch:TWO_TWO_DAY" }],
        [{ text: "Обсудим", callback_data: "job_form:sch:DISCUSS" }],
      ],
    },
  });
}

async function sendStartWhenPrompt(chatId: string): Promise<void> {
  await tgCall("jobs", "sendMessage", {
    chat_id: chatId,
    text: "Когда готов(а) выйти?",
    reply_markup: {
      inline_keyboard: [
        [{ text: "Сразу", callback_data: "job_form:when:NOW" }],
        [{ text: "Через неделю", callback_data: "job_form:when:IN_WEEK" }],
        [{ text: "Позже", callback_data: "job_form:when:LATER" }],
      ],
    },
  });
}

async function sendAboutPrompt(chatId: string): Promise<void> {
  await tgCall("jobs", "sendMessage", {
    chat_id: chatId,
    text: "Если хочешь, напиши пару слов о себе или отправь фото резюме. Этот шаг можно пропустить.",
    reply_markup: {
      inline_keyboard: [[{ text: "Пропустить →", callback_data: "job_form:about:skip" }]],
    },
  });
}

async function sendConsentPrompt(chatId: string): Promise<void> {
  const privacyUrl = getPrivacyUrl();
  await tgCall("jobs", "sendMessage", {
    chat_id: chatId,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    text:
      `Последний шаг — согласие на обработку персональных данных (152-ФЗ).\n\n` +
      `Мы используем имя, телефон и ответы анкеты только чтобы рассмотреть отклик и связаться с тобой по вакансии. ` +
      `Подробнее — в <a href="${esc(privacyUrl)}">политике обработки данных</a>.\n\n` +
      `Без согласия анкета не отправляется.`,
    reply_markup: {
      inline_keyboard: [
        [{ text: "✅ Согласен(на), отправить анкету", callback_data: "job_form:consent:yes" }],
        [{ text: "Отменить", callback_data: "job_form:consent:no" }],
      ],
    },
  });
}

// ───────────────────────── Карточка кандидата в группе поддержки ─────────────────────────

type CandidateRecord = {
  id: string;
  number: number;
  tgChatId: string;
  tgUsername: string | null;
  tgFirstName: string | null;
  source: string | null;
  vacancy: string | null;
  name: string | null;
  phone: string | null;
  experience: string | null;
  schedule: string | null;
  startWhen: string | null;
  about: string | null;
  resumeFileId: string | null;
  resumeFileKind: string | null;
  status: string;
  interviewAt: Date | null;
  decidedByName: string | null;
  submittedAt: Date | null;
  groupChatId: string | null;
  groupTopicId: number | null;
  groupMessageId: number | null;
  groupSenderBot: string | null;
};

export function formatCandidateGroupCard(c: CandidateRecord, isTest = false): string {
  const baseUrl = getSupportOsBaseUrl();
  const titlePrefix = isTest ? "[ТЕСТ] " : "";
  const lines: string[] = [
    `<b>${titlePrefix}Кандидат #${c.number} · ${esc(jobVacancyLabel(c.vacancy))}</b>`,
    `Статус: <b>${esc(jobStatusLabel(c.status))}</b>${c.decidedByName ? ` · ${esc(c.decidedByName)}` : ""}`,
  ];

  if (c.interviewAt) {
    lines.push(`📅 Собеседование: <b>${esc(formatMskInterview(c.interviewAt))}</b>`);
  }

  lines.push("");
  const nameParts = [`<b>${esc(c.name || c.tgFirstName || "Без имени")}</b>`];
  if (c.tgUsername) nameParts.push(`(@${esc(c.tgUsername)})`);
  lines.push(`Имя: ${nameParts.join(" ")}`);
  if (c.phone) lines.push(`Телефон: ${esc(c.phone)}`);
  lines.push(`Опыт: ${esc(jobExperienceLabel(c.experience))}`);
  lines.push(`График: ${esc(jobScheduleLabel(c.schedule))} · Выход: ${esc(jobStartWhenLabel(c.startWhen))}`);
  lines.push(`Источник: <code>${esc(jobSourceLabel(c.source))}</code>`);

  if (c.about) {
    lines.push(`О себе: ${esc(c.about.slice(0, 400))}`);
  }
  if (c.resumeFileId) {
    lines.push("📎 Приложено резюме (открывается в карточке в ОС)");
  }

  lines.push("");
  lines.push(`<a href="${esc(baseUrl)}/candidates?id=${encodeURIComponent(c.id)}">Открыть карточку в ладно. OS</a>`);
  return lines.join("\n");
}

function candidateCardKeyboard(c: CandidateRecord, mode: "default" | "invite_menu" = "default") {
  const baseUrl = getSupportOsBaseUrl();
  const osUrl = `${baseUrl}/candidates?id=${encodeURIComponent(c.id)}`;

  if (mode === "invite_menu") {
    return {
      inline_keyboard: [
        [
          { text: "Завтра 11:00", callback_data: `job:invite_quick:${c.id}:11` },
          { text: "Завтра 15:00", callback_data: `job:invite_quick:${c.id}:15` },
        ],
        [{ text: "Выбрать дату в ОС", url: `${osUrl}&action=invite` }],
        [{ text: "← Назад", callback_data: `job:back:${c.id}` }],
      ],
    };
  }

  const rows: Array<Array<{ text: string; callback_data?: string; url?: string }>> = [];
  if (c.status !== "REJECTED") {
    rows.push([
      { text: "📅 Позвать на собеседование", callback_data: `job:invite_menu:${c.id}` },
      { text: "❌ Отказ", callback_data: `job:reject:${c.id}` },
    ]);
  }
  rows.push([{ text: "🔗 Открыть в ОС", url: osUrl }]);
  return { inline_keyboard: rows };
}

export async function ensureJobsForumTopic(): Promise<{
  groupChatId: string;
  topicId: number;
  senderBot: BotKind;
} | null> {
  const [jobsCfg, supportCfg] = await Promise.all([
    db.jobsBotConfig.findUnique({ where: { id: "default" } }),
    db.supportBotConfig.findUnique({ where: { id: "default" } }),
  ]);

  const groupChatId = jobsCfg?.groupChatId || supportCfg?.groupChatId;
  if (!groupChatId) return null;

  // Проверяем, может ли @ladno_jobs_bot писать в группу напрямую; иначе используем @ladno_support_agent
  let senderBot: BotKind = "support";
  const jobsMe = await tgCall<{ id: number }>("jobs", "getMe");
  if (jobsMe.ok && jobsMe.result?.id) {
    const member = await tgCall<{ status?: string }>("jobs", "getChatMember", {
      chat_id: groupChatId,
      user_id: jobsMe.result.id,
    });
    if (member.ok && member.result?.status && ["administrator", "creator", "member"].includes(member.result.status)) {
      senderBot = "jobs";
    }
  }

  if (jobsCfg?.topicId && jobsCfg.topicId > 0) {
    return { groupChatId, topicId: jobsCfg.topicId, senderBot };
  }

  // Создаём тему «Вакансии» в группе поддержки через бота с правами на темы
  const created = await tgCall<{ message_thread_id: number }>(senderBot, "createForumTopic", {
    chat_id: groupChatId,
    name: "Вакансии",
  });

  if (!created.ok || !created.result?.message_thread_id) {
    console.error("[jobs-bot] createForumTopic failed:", created.description);
    return null;
  }

  const topicId = created.result.message_thread_id;
  await db.jobsBotConfig.upsert({
    where: { id: "default" },
    create: {
      id: "default",
      groupChatId,
      topicId,
      topicName: "Вакансии",
    },
    update: {
      groupChatId,
      topicId,
      topicName: "Вакансии",
    },
  });

  return { groupChatId, topicId, senderBot };
}

export async function postOrUpdateCandidateGroupCard(
  c: CandidateRecord,
  opts?: { isTest?: boolean },
): Promise<{ groupChatId: string; topicId: number; messageId: number; senderBot: BotKind } | null> {
  const isTest = opts?.isTest ?? (c.source?.toLowerCase().includes("test") ?? false);

  // Если карточка уже отправлена — обновляем её текст и кнопки
  if (c.groupChatId && c.groupMessageId) {
    const bot: BotKind = c.groupSenderBot === "jobs" ? "jobs" : "support";
    await tgCall(bot, "editMessageText", {
      chat_id: c.groupChatId,
      message_id: c.groupMessageId,
      text: formatCandidateGroupCard(c, isTest),
      parse_mode: "HTML",
      disable_web_page_preview: true,
      reply_markup: candidateCardKeyboard(c, "default"),
    });
    return {
      groupChatId: c.groupChatId,
      topicId: c.groupTopicId ?? 0,
      messageId: c.groupMessageId,
      senderBot: bot,
    };
  }

  const topic = await ensureJobsForumTopic();
  if (!topic) return null;

  const sent = await tgCall<{ message_id: number }>(topic.senderBot, "sendMessage", {
    chat_id: topic.groupChatId,
    message_thread_id: topic.topicId,
    text: formatCandidateGroupCard(c, isTest),
    parse_mode: "HTML",
    disable_web_page_preview: true,
    reply_markup: candidateCardKeyboard(c, "default"),
  });

  if (!sent.ok || !sent.result?.message_id) {
    console.error("[jobs-bot] sendMessage to group failed:", sent.description);
    return null;
  }

  await db.jobCandidate.update({
    where: { id: c.id },
    data: {
      groupChatId: topic.groupChatId,
      groupTopicId: topic.topicId,
      groupMessageId: sent.result.message_id,
      groupSenderBot: topic.senderBot,
    },
  });

  return {
    groupChatId: topic.groupChatId,
    topicId: topic.topicId,
    messageId: sent.result.message_id,
    senderBot: topic.senderBot,
  };
}

// ───────────────────────── Уведомления кандидату от @ladno_jobs_bot ─────────────────────────

export async function sendCandidateInvitation(
  c: Pick<CandidateRecord, "tgChatId" | "name" | "tgFirstName">,
  interviewAt: Date,
  note?: string | null,
): Promise<boolean> {
  const displayName = c.name || c.tgFirstName || "привет";
  const when = formatMskInterview(interviewAt);
  const noteLine = note?.trim() ? `\n💬 ${esc(note.trim())}` : "";
  const text =
    `Привет, ${esc(displayName)}! 👋\n` +
    `Ждём тебя на собеседование в пекарню <b>ладно.</b>\n\n` +
    `📅 Когда: <b>${esc(when)}</b>\n` +
    `📍 Адрес: ${esc(BAKERY_ADDRESS)}${noteLine}\n\n` +
    `Если время не подойдёт — напиши или позвони нам, подберём другое.`;

  const res = await tgCall("jobs", "sendMessage", {
    chat_id: c.tgChatId,
    text,
    parse_mode: "HTML",
  });
  return res.ok;
}

export async function sendCandidateRejection(
  c: Pick<CandidateRecord, "tgChatId" | "name" | "tgFirstName">,
): Promise<boolean> {
  const displayName = c.name || c.tgFirstName || "";
  const greeting = displayName ? `Привет, ${esc(displayName)}.` : "Привет.";
  const text =
    `${greeting} Спасибо за интерес к пекарне <b>ладно.</b> и время на анкету!\n\n` +
    `Сейчас мы не готовы пригласить тебя на собеседование — выбрали других кандидатов на эту смену. ` +
    `Сохраним контакт на случай новых вакансий. Удачи в поиске!`;

  const res = await tgCall("jobs", "sendMessage", {
    chat_id: c.tgChatId,
    text,
    parse_mode: "HTML",
  });
  return res.ok;
}

export async function getJobsTopicUrl(): Promise<string | null> {
  const [jobsCfg, supportCfg] = await Promise.all([
    db.jobsBotConfig.findUnique({ where: { id: "default" } }),
    db.supportBotConfig.findUnique({ where: { id: "default" } }),
  ]);
  const chatId = jobsCfg?.groupChatId || supportCfg?.groupChatId;
  return buildSupportTopicUrl(chatId, jobsCfg?.topicId);
}

// ───────────────────────── Обработка кнопок руководителя в группе ─────────────────────────

export async function handleJobsGroupCallback(
  cb: JobsTgCallbackQuery,
  receivedByBot: BotKind,
): Promise<boolean> {
  const data = cb.data ?? "";
  if (!data.startsWith("job:")) return false;

  const parts = data.split(":");
  const action = parts[1];
  const candidateId = parts[2];
  if (!action || !candidateId) {
    await tgCall(receivedByBot, "answerCallbackQuery", { callback_query_id: cb.id });
    return true;
  }

  const candidate = await db.jobCandidate.findUnique({ where: { id: candidateId } });
  if (!candidate) {
    await tgCall(receivedByBot, "answerCallbackQuery", {
      callback_query_id: cb.id,
      text: "Кандидат не найден",
    });
    return true;
  }

  const msgChatId = cb.message?.chat?.id ? String(cb.message.chat.id) : candidate.groupChatId;
  const msgId = cb.message?.message_id ?? candidate.groupMessageId;
  const staffName = formatTgUserName(cb.from);
  const isTest = candidate.source?.toLowerCase().includes("test") ?? false;

  if (action === "invite_menu") {
    if (msgChatId && msgId) {
      await tgCall(receivedByBot, "editMessageReplyMarkup", {
        chat_id: msgChatId,
        message_id: msgId,
        reply_markup: candidateCardKeyboard(candidate, "invite_menu"),
      });
    }
    await tgCall(receivedByBot, "answerCallbackQuery", {
      callback_query_id: cb.id,
      text: "Выбери время собеседования",
    });
    return true;
  }

  if (action === "back") {
    if (msgChatId && msgId) {
      await tgCall(receivedByBot, "editMessageReplyMarkup", {
        chat_id: msgChatId,
        message_id: msgId,
        reply_markup: candidateCardKeyboard(candidate, "default"),
      });
    }
    await tgCall(receivedByBot, "answerCallbackQuery", { callback_query_id: cb.id });
    return true;
  }

  if (action === "invite_quick") {
    const hour = Number(parts[3] ?? "11");
    const interviewAt = tomorrowMskAt(hour === 15 ? 15 : 11);
    const updated = await db.jobCandidate.update({
      where: { id: candidate.id },
      data: {
        status: "INVITED",
        interviewAt,
        decidedByName: staffName,
        decidedAt: new Date(),
      },
    });
    const sent = await sendCandidateInvitation(updated, interviewAt);
    if (msgChatId && msgId) {
      await tgCall(receivedByBot, "editMessageText", {
        chat_id: msgChatId,
        message_id: msgId,
        text: formatCandidateGroupCard(updated, isTest),
        parse_mode: "HTML",
        disable_web_page_preview: true,
        reply_markup: candidateCardKeyboard(updated, "default"),
      });
    }
    await tgCall(receivedByBot, "answerCallbackQuery", {
      callback_query_id: cb.id,
      text: sent
        ? `Приглашение отправлено на ${formatMskInterview(interviewAt)}`
        : "Статус обновлён (в Telegram отправить не удалось)",
    });
    return true;
  }

  if (action === "reject") {
    const updated = await db.jobCandidate.update({
      where: { id: candidate.id },
      data: {
        status: "REJECTED",
        decidedByName: staffName,
        decidedAt: new Date(),
      },
    });
    const sent = await sendCandidateRejection(updated);
    if (msgChatId && msgId) {
      await tgCall(receivedByBot, "editMessageText", {
        chat_id: msgChatId,
        message_id: msgId,
        text: formatCandidateGroupCard(updated, isTest),
        parse_mode: "HTML",
        disable_web_page_preview: true,
        reply_markup: candidateCardKeyboard(updated, "default"),
      });
    }
    await tgCall(receivedByBot, "answerCallbackQuery", {
      callback_query_id: cb.id,
      text: sent ? "Отказ отправлен кандидату" : "Статус обновлён (в Telegram отправить не удалось)",
    });
    return true;
  }

  await tgCall(receivedByBot, "answerCallbackQuery", { callback_query_id: cb.id });
  return true;
}

// ───────────────────────── Обработка анкеты кандидата ─────────────────────────

async function handleCandidateCallback(cb: JobsTgCallbackQuery): Promise<void> {
  const chatId = cb.message?.chat?.id ? String(cb.message.chat.id) : String(cb.from.id);
  const data = cb.data ?? "";
  const candidate = await db.jobCandidate.findUnique({ where: { tgChatId: chatId } });

  await tgCall("jobs", "answerCallbackQuery", { callback_query_id: cb.id });

  if (!candidate) {
    await sendVacancyPrompt(chatId);
    return;
  }

  if (data === "job_form:keep") {
    await tgCall("jobs", "sendMessage", {
      chat_id: chatId,
      text: "Хорошо, оставили прежнюю анкету. Мы на связи!",
    });
    return;
  }

  if (data === "job_form:restart") {
    await db.jobCandidate.update({
      where: { id: candidate.id },
      data: { step: "VACANCY", consentGiven: false },
    });
    await sendVacancyPrompt(chatId, true);
    return;
  }

  if (data.startsWith("job_form:vac:")) {
    const vacancy = data.slice("job_form:vac:".length);
    if (vacancy !== "BARISTA_CASHIER" && vacancy !== "BAKER") return;
    await db.jobCandidate.update({
      where: { id: candidate.id },
      data: { vacancy, step: "NAME" },
    });
    await sendNamePrompt(chatId, cb.from.first_name || candidate.tgFirstName);
    return;
  }

  if (data === "job_form:name_tg") {
    const name = [cb.from.first_name, cb.from.last_name].filter(Boolean).join(" ").trim() || candidate.tgFirstName || "Кандидат";
    await db.jobCandidate.update({
      where: { id: candidate.id },
      data: { name, step: "PHONE" },
    });
    await sendPhonePrompt(chatId);
    return;
  }

  if (data.startsWith("job_form:exp:")) {
    const exp = data.slice("job_form:exp:".length);
    if (!["NONE", "UNDER_1Y", "OVER_1Y"].includes(exp)) return;
    await db.jobCandidate.update({
      where: { id: candidate.id },
      data: { experience: exp, step: "SCHEDULE" },
    });
    await sendSchedulePrompt(chatId);
    return;
  }

  if (data.startsWith("job_form:sch:")) {
    const sch = data.slice("job_form:sch:".length);
    if (!["TWO_TWO_MORNING", "TWO_TWO_DAY", "DISCUSS"].includes(sch)) return;
    await db.jobCandidate.update({
      where: { id: candidate.id },
      data: { schedule: sch, step: "START_WHEN" },
    });
    await sendStartWhenPrompt(chatId);
    return;
  }

  if (data.startsWith("job_form:when:")) {
    const when = data.slice("job_form:when:".length);
    if (!["NOW", "IN_WEEK", "LATER"].includes(when)) return;
    await db.jobCandidate.update({
      where: { id: candidate.id },
      data: { startWhen: when, step: "ABOUT" },
    });
    await sendAboutPrompt(chatId);
    return;
  }

  if (data === "job_form:about:skip") {
    await db.jobCandidate.update({
      where: { id: candidate.id },
      data: { step: "CONSENT" },
    });
    await sendConsentPrompt(chatId);
    return;
  }

  if (data === "job_form:consent:no") {
    await db.jobCandidate.update({
      where: { id: candidate.id },
      data: { consentGiven: false, step: "CONSENT" },
    });
    await tgCall("jobs", "sendMessage", {
      chat_id: chatId,
      text: "Хорошо, анкету не отправляем. Если передумаешь — просто напиши /start.",
    });
    return;
  }

  if (data === "job_form:consent:yes") {
    if (!candidate.vacancy || !candidate.name || !candidate.phone) {
      await tgCall("jobs", "sendMessage", {
        chat_id: chatId,
        text: "Похоже, анкета заполнена не до конца. Давай начнём заново — /start",
      });
      return;
    }

    const now = new Date();
    const updated = await db.jobCandidate.update({
      where: { id: candidate.id },
      data: {
        consentGiven: true,
        consentAt: now,
        step: "COMPLETED",
        status: candidate.status === "DRAFT" ? "NEW" : candidate.status,
        submittedAt: now,
      },
    });

    await tgCall("jobs", "sendMessage", {
      chat_id: chatId,
      parse_mode: "HTML",
      text:
        `Спасибо! Позвоним в течение дня.\n\n` +
        `📍 Пекарня <b>ладно.</b>\n${esc(BAKERY_ADDRESS)}\n\n` +
        `Если захочешь обновить анкету — просто отправь /start.`,
    });

    await postOrUpdateCandidateGroupCard(updated);
  }
}

async function handlePrivateMessage(msg: TgMessage): Promise<void> {
  const chatId = String(msg.chat.id);
  const text = msg.text?.trim() ?? "";
  const tgUsername = msg.from?.username ?? null;
  const tgFirstName = msg.from?.first_name ?? null;

  // Команда /start (с опциональной меткой источника deep link)
  if (/^\/start(?:@[A-Za-z0-9_]+)?(?:\s|$)/i.test(text)) {
    const parsedSource = parseStartSource(text);
    const existing = await db.jobCandidate.findUnique({ where: { tgChatId: chatId } });

    if (existing && existing.status !== "DRAFT") {
      // Повторный /start: не плодим дубли, обновляем username и при необходимости источник
      await db.jobCandidate.update({
        where: { id: existing.id },
        data: {
          tgUsername,
          tgFirstName,
          ...(parsedSource ? { source: parsedSource } : {}),
        },
      });
      await tgCall("jobs", "sendMessage", {
        chat_id: chatId,
        parse_mode: "HTML",
        text:
          `Привет! Это пекарня <b>ладно.</b>\n` +
          `Мы уже получили твою анкету (#${existing.number}, ${esc(jobVacancyLabel(existing.vacancy))}).\n\n` +
          `Хочешь обновить данные?`,
        reply_markup: {
          inline_keyboard: [
            [{ text: "✏️ Обновить анкету", callback_data: "job_form:restart" }],
            [{ text: "Оставить как есть", callback_data: "job_form:keep" }],
          ],
        },
      });
      return;
    }

    await db.jobCandidate.upsert({
      where: { tgChatId: chatId },
      create: {
        tgChatId: chatId,
        tgUsername,
        tgFirstName,
        source: parsedSource ?? "direct",
        step: "VACANCY",
        status: "DRAFT",
      },
      update: {
        tgUsername,
        tgFirstName,
        ...(parsedSource ? { source: parsedSource } : {}),
        step: "VACANCY",
      },
    });
    await sendVacancyPrompt(chatId, false);
    return;
  }

  if (/^\/help(?:@[A-Za-z0-9_]+)?$/i.test(text)) {
    await tgCall("jobs", "sendMessage", {
      chat_id: chatId,
      parse_mode: "HTML",
      text:
        `Это бот вакансий пекарни <b>ладно.</b> (${esc(BAKERY_ADDRESS)}).\n` +
        `Нажми /start, чтобы заполнить или обновить анкету.`,
    });
    return;
  }

  const candidate = await db.jobCandidate.findUnique({ where: { tgChatId: chatId } });
  if (!candidate) {
    await tgCall("jobs", "sendMessage", {
      chat_id: chatId,
      text: "Нажми /start, чтобы заполнить анкету в пекарню ладно.",
    });
    return;
  }

  // Шаг: Имя
  if (candidate.step === "NAME") {
    if (!text || text.startsWith("/")) {
      await sendNamePrompt(chatId, tgFirstName);
      return;
    }
    await db.jobCandidate.update({
      where: { id: candidate.id },
      data: { name: text.slice(0, 120), step: "PHONE" },
    });
    await sendPhonePrompt(chatId);
    return;
  }

  // Шаг: Телефон (контакт или ручной ввод)
  if (candidate.step === "PHONE") {
    const rawPhone = msg.contact?.phone_number || text;
    const formatted = normalizeRuPhone(rawPhone);
    if (!formatted) {
      await tgCall("jobs", "sendMessage", {
        chat_id: chatId,
        text: "Не получилось распознать номер. Нажми «Поделиться контактом» или напиши в формате +7 999 123-45-67.",
      });
      return;
    }
    await db.jobCandidate.update({
      where: { id: candidate.id },
      data: { phone: formatted, step: "EXPERIENCE" },
    });
    await sendExperiencePrompt(chatId);
    return;
  }

  // Шаг: О себе / фото резюме
  if (candidate.step === "ABOUT") {
    let about = candidate.about;
    let resumeFileId = candidate.resumeFileId;
    let resumeFileKind = candidate.resumeFileKind;

    if (msg.photo && msg.photo.length > 0) {
      const largest = msg.photo[msg.photo.length - 1];
      resumeFileId = largest.file_id;
      resumeFileKind = "photo";
      if (msg.caption?.trim()) about = msg.caption.trim().slice(0, 1000);
    } else if (msg.document?.file_id) {
      resumeFileId = msg.document.file_id;
      resumeFileKind = "document";
      if (msg.caption?.trim()) about = msg.caption.trim().slice(0, 1000);
    } else if (text && !text.startsWith("/")) {
      about = text.slice(0, 1000);
    } else {
      await sendAboutPrompt(chatId);
      return;
    }

    await db.jobCandidate.update({
      where: { id: candidate.id },
      data: { about, resumeFileId, resumeFileKind, step: "CONSENT" },
    });
    await sendConsentPrompt(chatId);
    return;
  }

  // Если пользователь написал текст на кнопочном шаге — мягко напомним
  if (candidate.step === "VACANCY") {
    await sendVacancyPrompt(chatId);
  } else if (candidate.step === "EXPERIENCE") {
    await sendExperiencePrompt(chatId);
  } else if (candidate.step === "SCHEDULE") {
    await sendSchedulePrompt(chatId);
  } else if (candidate.step === "START_WHEN") {
    await sendStartWhenPrompt(chatId);
  } else if (candidate.step === "CONSENT") {
    await sendConsentPrompt(chatId);
  } else {
    await tgCall("jobs", "sendMessage", {
      chat_id: chatId,
      text: "Анкета уже отправлена! Если хочешь что-то поменять — нажми /start.",
    });
  }
}

export async function handleJobsTelegramWebhook(rawUpdate: unknown): Promise<void> {
  if (!rawUpdate || typeof rawUpdate !== "object") return;
  const update = rawUpdate as TgUpdate;

  if (update.callback_query) {
    const data = update.callback_query.data ?? "";
    if (data.startsWith("job:")) {
      await handleJobsGroupCallback(update.callback_query, "jobs");
      return;
    }
    if (data.startsWith("job_form:")) {
      await handleCandidateCallback(update.callback_query);
      return;
    }
    await tgCall("jobs", "answerCallbackQuery", { callback_query_id: update.callback_query.id });
    return;
  }

  if (update.message && update.message.chat.type === "private") {
    await handlePrivateMessage(update.message);
  }
}
