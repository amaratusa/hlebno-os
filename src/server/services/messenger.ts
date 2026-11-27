import { assertUploadsAllowed } from "../demo";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { db } from "../db";
import { audit } from "../audit";
import { assertPerm, can, type AuthCtx } from "../auth/context";
import { resolvePermissions } from "../auth/permissions";
import { badRequest, forbidden, notFound } from "../errors";
import { publish } from "../messenger-bus";
import { notify } from "../integrations";
import { safeFileName } from "./attachments";
import { todayMsk } from "@/lib/dates";
import type { RoleCode } from "@/lib/labels";
import type { Prisma } from "@/generated/prisma/client";
import {
  ANNOUNCEMENTS_KEY, MAX_BODY, MAX_FILE_BYTES, MAX_FILES, canDeleteMessage, canEditMessage, canPin, canPost, desiredAutoChats, directKey,
  membershipDiff, readByCount, sniffMime, type ConversationKind, type RuleUser,
} from "@/lib/messenger";

// ── Общие помощники ──

function ruleUser(ctx: AuthCtx): RuleUser {
  return { id: ctx.user.id, role: ctx.user.role, moderator: can(ctx, "messenger.moderate") };
}

function uploadDir() {
  return path.resolve(/*turbopackIgnore: true*/ process.env.UPLOAD_DIR ?? "./storage/uploads");
}

const memberUser = { select: { id: true, name: true, role: true, isActive: true } } as const;

/** Участник и чат; чужие чаты для пользователя «не существуют» (404, а не 403). */
async function loadMembership(ctx: AuthCtx, conversationId: string) {
  assertPerm(ctx, "messenger.use");
  const member = await db.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId, userId: ctx.user.id } },
    include: { conversation: { include: { members: { include: { user: memberUser } } } } },
  });
  if (!member) throw notFound("Чат не найден");
  return member;
}

type Loaded = Awaited<ReturnType<typeof loadMembership>>;

function peerOf(m: Loaded, me: string) {
  return m.conversation.kind === "DIRECT" ? m.conversation.members.find((x) => x.userId !== me)?.user ?? null : null;
}

function postAllowed(ctx: AuthCtx, m: Loaded) {
  const peer = peerOf(m, ctx.user.id);
  return canPost(m.conversation, m, ruleUser(ctx), { peerActive: m.conversation.kind === "DIRECT" ? !!peer?.isActive : undefined });
}

function memberIds(m: Loaded) {
  return m.conversation.members.map((x) => x.userId);
}

// ── Синхронизация автоматических чатов ──

let lastSync = 0;
const SYNC_EVERY_MS = 30_000;

/** Сбросить таймер: следующий запрос списка чатов пересоберёт состав. */
export function markMessengerDirty() {
  lastSync = 0;
}

export async function ensureSynced() {
  if (Date.now() - lastSync < SYNC_EVERY_MS) return;
  lastSync = Date.now();
  await syncAutoConversations();
}

/** Создать/обновить чаты точек, отделов, смен и канал объявлений; состав — из ролей, карточек сотрудников и графика. */
export async function syncAutoConversations() {
  const today = todayMsk();
  const [users, outlets, shifts] = await Promise.all([
    db.user.findMany({ select: { id: true, role: true, isActive: true, permissions: true, employee: { select: { outletId: true, status: true } } } }),
    db.outlet.findMany({ select: { id: true, name: true, status: true } }),
    db.shift.findMany({ where: { date: new Date(`${today}T00:00:00.000Z`), employee: { userId: { not: null } } }, select: { outletId: true, employee: { select: { userId: true, outletId: true } } } }),
  ]);
  const desired = desiredAutoChats(
    users.map((u) => ({ id: u.id, role: u.role as RoleCode, isActive: u.isActive, canChat: resolvePermissions(u.role as RoleCode, u.permissions).has("messenger.use"), employee: u.employee })),
    outlets,
    shifts.map((s) => ({ userId: s.employee.userId!, outletId: s.outletId ?? s.employee.outletId, date: today })),
    today,
  );
  const changed = new Set<string>();
  for (const d of desired) {
    let conv = await db.conversation.findUnique({ where: { autoKey: d.autoKey }, include: { members: true } });
    if (!conv) {
      conv = await db.conversation.create({ data: { kind: d.kind, autoKey: d.autoKey, title: d.title, description: d.description, outletId: d.outletId }, include: { members: true } });
    } else if (conv.title !== d.title || conv.archivedAt) {
      await db.conversation.update({ where: { id: conv.id }, data: { title: d.title, archivedAt: null } });
    }
    const diff = membershipDiff(conv.members, d.userIds);
    if (diff.add.length) {
      await db.conversationMember.createMany({ data: diff.add.map((userId) => ({ conversationId: conv.id, userId, auto: true, role: d.admins.includes(userId) ? "ADMIN" : "MEMBER" })), skipDuplicates: true });
    }
    if (diff.remove.length) await db.conversationMember.deleteMany({ where: { conversationId: conv.id, userId: { in: diff.remove } } });
    if (diff.add.length || diff.remove.length) [...diff.add, ...diff.remove].forEach((u) => changed.add(u));
  }
  // Прошлые смены уходят в архив (только чтение).
  await db.conversation.updateMany({ where: { autoKey: { startsWith: "shift:", notIn: desired.map((d) => d.autoKey) }, archivedAt: null }, data: { archivedAt: new Date() } });
  for (const u of changed) publish([u], { type: "conversation", conversationId: "" });
  return { chats: desired.length };
}

// ── Списки ──

async function unreadRows(userId: string) {
  return db.$queryRaw<{ conversationId: string; n: number }[]>`
    SELECT m."conversationId", count(*)::int AS n
    FROM "Message" m
    JOIN "ConversationMember" cm ON cm."conversationId" = m."conversationId" AND cm."userId" = ${userId}
    WHERE m."deletedAt" IS NULL
      AND (m."authorId" IS NULL OR m."authorId" <> ${userId})
      AND (cm."lastReadAt" IS NULL OR m."createdAt" > cm."lastReadAt")
    GROUP BY m."conversationId"`;
}

export async function unreadSummary(ctx: AuthCtx) {
  if (!can(ctx, "messenger.use")) return { total: 0, conversations: 0, announcements: 0 };
  const [rows, muted, ann] = await Promise.all([
    unreadRows(ctx.user.id),
    db.conversationMember.findMany({ where: { userId: ctx.user.id, muted: true }, select: { conversationId: true } }),
    db.conversation.findUnique({ where: { autoKey: ANNOUNCEMENTS_KEY }, select: { id: true } }),
  ]);
  const mutedSet = new Set(muted.map((m) => m.conversationId));
  const counted = rows.filter((r) => !mutedSet.has(r.conversationId));
  return {
    total: counted.reduce((s, r) => s + r.n, 0),
    conversations: counted.length,
    announcements: rows.find((r) => r.conversationId === ann?.id)?.n ?? 0,
  };
}

export async function listConversations(ctx: AuthCtx) {
  assertPerm(ctx, "messenger.use");
  await ensureSynced();
  const [members, unread] = await Promise.all([
    db.conversationMember.findMany({
      where: { userId: ctx.user.id },
      include: {
        conversation: {
          include: {
            members: { include: { user: memberUser } },
            messages: { orderBy: { createdAt: "desc" }, take: 1, include: { author: { select: { name: true } }, attachments: { select: { id: true } } } },
          },
        },
      },
    }),
    unreadRows(ctx.user.id),
  ]);
  const unreadMap = new Map(unread.map((r) => [r.conversationId, r.n]));
  const rows = members.map((m) => {
    const c = m.conversation;
    const peer = c.kind === "DIRECT" ? c.members.find((x) => x.userId !== ctx.user.id)?.user ?? null : null;
    const last = c.messages[0];
    return {
      id: c.id,
      kind: c.kind as ConversationKind,
      title: peer ? peer.name : c.title ?? "Без названия",
      autoKey: c.autoKey,
      archived: !!c.archivedAt,
      muted: m.muted,
      memberCount: c.members.length,
      peer: peer ? { id: peer.id, name: peer.name, role: peer.role as RoleCode, isActive: peer.isActive } : null,
      unread: unreadMap.get(c.id) ?? 0,
      lastMessage: last
        ? { id: last.id, at: last.createdAt.toISOString(), author: last.author?.name ?? null, mine: last.authorId === ctx.user.id, text: last.deletedAt ? "Сообщение удалено" : last.body || (last.attachments.length ? "Вложение" : "") }
        : null,
      sortAt: (c.lastMessageAt ?? c.createdAt).toISOString(),
    };
  });
  const rank = (r: (typeof rows)[number]) => (r.autoKey === ANNOUNCEMENTS_KEY ? 1 : 0);
  // Объявления сверху, затем чаты с перепиской по свежести, пустые и архивные — ниже.
  return rows.sort((a, b) => rank(b) - rank(a) || Number(a.archived) - Number(b.archived) || Number(!a.lastMessage) - Number(!b.lastMessage) || b.sortAt.localeCompare(a.sortAt));
}

/** Коллеги для личных сообщений: все работающие сотрудники с доступом к мессенджеру. */
export async function listContacts(ctx: AuthCtx) {
  assertPerm(ctx, "messenger.use");
  const users = await db.user.findMany({ where: { isActive: true, id: { not: ctx.user.id } }, select: { id: true, name: true, role: true, permissions: true, employee: { select: { position: true, outlet: { select: { name: true } } } } }, orderBy: { name: "asc" } });
  return users
    .filter((u) => resolvePermissions(u.role as RoleCode, u.permissions).has("messenger.use"))
    .map((u) => ({ id: u.id, name: u.name, role: u.role as RoleCode, position: u.employee?.position ?? null, outlet: u.employee?.outlet?.name ?? null }));
}

export async function getConversation(ctx: AuthCtx, id: string) {
  const m = await loadMembership(ctx, id);
  const c = m.conversation;
  const peer = peerOf(m, ctx.user.id);
  const pinned = await db.message.findMany({ where: { conversationId: id, pinnedAt: { not: null }, deletedAt: null }, orderBy: { pinnedAt: "desc" }, take: 10, include: { author: { select: { name: true } } } });
  const u = ruleUser(ctx);
  return {
    id: c.id,
    kind: c.kind as ConversationKind,
    title: peer ? peer.name : c.title ?? "Без названия",
    description: peer ? null : c.description,
    autoKey: c.autoKey,
    archived: !!c.archivedAt,
    muted: m.muted,
    myRole: m.role,
    peer: peer ? { id: peer.id, name: peer.name, role: peer.role as RoleCode, isActive: peer.isActive } : null,
    members: c.members
      .map((x) => ({ userId: x.userId, name: x.user.name, role: x.user.role as RoleCode, isActive: x.user.isActive, memberRole: x.role, auto: x.auto, lastReadAt: x.lastReadAt?.toISOString() ?? null }))
      .sort((a, b) => a.name.localeCompare(b.name, "ru")),
    pinned: pinned.map((p) => ({ id: p.id, body: p.body, author: p.author?.name ?? null, at: p.createdAt.toISOString() })),
    can: {
      post: postAllowed(ctx, m),
      pin: canPin(c, m, u),
      moderate: u.moderator,
      manage: u.moderator && c.kind !== "DIRECT",
    },
  };
}

const messageInclude = {
  author: { select: { id: true, name: true, role: true } },
  attachments: { select: { id: true, fileName: true, mimeType: true, sizeBytes: true } },
  replyTo: { select: { id: true, body: true, deletedAt: true, author: { select: { name: true } } } },
} as const;

type MessageRow = Prisma.MessageGetPayload<{ include: typeof messageInclude }>;

function presentMessage(msg: MessageRow, ctx: AuthCtx, members: { userId: string; lastReadAt: Date | null }[]) {
  const deleted = !!msg.deletedAt;
  const moderator = can(ctx, "messenger.moderate");
  return {
    id: msg.id,
    conversationId: msg.conversationId,
    author: msg.author ? { id: msg.author.id, name: msg.author.name, role: msg.author.role as RoleCode } : null,
    mine: msg.authorId === ctx.user.id,
    body: deleted ? "" : msg.body,
    deleted,
    editedAt: msg.editedAt?.toISOString() ?? null,
    pinned: !!msg.pinnedAt && !deleted,
    createdAt: msg.createdAt.toISOString(),
    attachments: deleted ? [] : msg.attachments,
    replyTo: msg.replyTo ? { id: msg.replyTo.id, author: msg.replyTo.author?.name ?? null, body: msg.replyTo.deletedAt ? "Сообщение удалено" : msg.replyTo.body.slice(0, 140) } : null,
    readBy: readByCount(msg, members),
    recipients: members.filter((x) => x.userId !== msg.authorId).length,
    can: { edit: canEditMessage(msg, ctx.user.id), delete: canDeleteMessage(msg, ctx.user.id, moderator) },
  };
}

export async function listMessages(ctx: AuthCtx, id: string, q: { before?: string; after?: string; limit?: number; around?: string }) {
  const m = await loadMembership(ctx, id);
  const limit = Math.min(Math.max(q.limit ?? 50, 1), 100);
  let rows: MessageRow[];
  if (q.after) {
    rows = await db.message.findMany({ where: { conversationId: id, createdAt: { gt: new Date(q.after) } }, orderBy: { createdAt: "asc" }, take: limit, include: messageInclude });
  } else {
    let before = q.before ? new Date(q.before) : undefined;
    if (q.around) {
      const target = await db.message.findFirst({ where: { id: q.around, conversationId: id }, select: { createdAt: true } });
      if (target) {
        const newer = await db.message.findMany({ where: { conversationId: id, createdAt: { gt: target.createdAt } }, orderBy: { createdAt: "asc" }, take: 10, select: { createdAt: true } });
        before = newer.length === 10 ? new Date(newer[9].createdAt.getTime() + 1) : undefined;
      }
    }
    rows = (await db.message.findMany({ where: { conversationId: id, ...(before ? { createdAt: { lt: before } } : {}) }, orderBy: { createdAt: "desc" }, take: limit + 1, include: messageInclude })).reverse();
  }
  const hasMore = !q.after && rows.length > limit;
  if (hasMore) rows = rows.slice(1);
  const members = m.conversation.members.map((x) => ({ userId: x.userId, lastReadAt: x.lastReadAt }));
  return { messages: rows.map((r) => presentMessage(r, ctx, members)), hasMore };
}

// ── Отправка и изменение сообщений ──

export interface IncomingFile { name: string; type: string; size: number; data: Uint8Array }

export async function sendMessage(ctx: AuthCtx, id: string, input: { body: string; replyToId?: string | null; files?: IncomingFile[] }) {
  const m = await loadMembership(ctx, id);
  if (!postAllowed(ctx, m)) {
    throw forbidden(m.conversation.archivedAt ? "Чат в архиве: только чтение" : m.conversation.kind === "CHANNEL" ? "В канал пишут руководство и управляющие" : "Собеседник больше не работает в компании");
  }
  const body = input.body.replace(/\r\n/g, "\n").trim();
  const files = input.files ?? [];
  if (!body && !files.length) throw badRequest("Пустое сообщение");
  if (body.length > MAX_BODY) throw badRequest(`Сообщение длиннее ${MAX_BODY} символов`);
  if (files.length > MAX_FILES) throw badRequest(`Не больше ${MAX_FILES} файлов в одном сообщении`);
  if (files.length) assertUploadsAllowed();
  const prepared: { fileName: string; mimeType: string; sizeBytes: number; storageKey: string; data: Uint8Array }[] = [];
  for (const f of files) {
    if (f.size === 0) throw badRequest(`Пустой файл: ${f.name}`);
    if (f.size > MAX_FILE_BYTES) throw badRequest(`Файл больше 10 МБ: ${f.name}`);
    const mime = sniffMime(f.data.subarray(0, 16));
    if (!mime) throw badRequest(`Можно прикреплять только фото (JPG, PNG, WebP, GIF) и PDF: ${f.name}`);
    prepared.push({ fileName: safeFileName(f.name), mimeType: mime, sizeBytes: f.size, storageKey: `messenger/${new Date().toISOString().slice(0, 7)}/${randomUUID()}`, data: f.data });
  }
  if (input.replyToId) {
    const r = await db.message.findFirst({ where: { id: input.replyToId, conversationId: id } });
    if (!r) throw badRequest("Сообщение для ответа не найдено в этом чате");
  }
  for (const p of prepared) {
    const dest = path.join(/*turbopackIgnore: true*/ uploadDir(), p.storageKey);
    await mkdir(path.dirname(dest), { recursive: true });
    await writeFile(dest, p.data);
  }
  const now = new Date();
  const msg = await db.message.create({
    data: {
      conversationId: id, authorId: ctx.user.id, body, replyToId: input.replyToId || null, createdAt: now,
      attachments: { create: prepared.map((p) => ({ fileName: p.fileName, mimeType: p.mimeType, sizeBytes: p.sizeBytes, storageKey: p.storageKey, uploadedById: ctx.user.id })) },
    },
    include: messageInclude,
  });
  await Promise.all([
    db.conversation.update({ where: { id }, data: { lastMessageAt: now } }),
    db.conversationMember.update({ where: { conversationId_userId: { conversationId: id, userId: ctx.user.id } }, data: { lastReadAt: now } }),
  ]);
  publish(memberIds(m), { type: "message", conversationId: id, messageId: msg.id });
  if (m.conversation.autoKey === ANNOUNCEMENTS_KEY) {
    void notify(`📣 Объявление от ${ctx.user.name}:\n${body.slice(0, 900) || "(вложение)"}`, `chat-${msg.id}`, "messenger");
  }
  const members = m.conversation.members.map((x) => ({ userId: x.userId, lastReadAt: x.userId === ctx.user.id ? now : x.lastReadAt }));
  return presentMessage(msg, ctx, members);
}

async function loadMessage(ctx: AuthCtx, messageId: string) {
  assertPerm(ctx, "messenger.use");
  const msg = await db.message.findUnique({ where: { id: messageId }, select: { conversationId: true } });
  if (!msg) throw notFound("Сообщение не найдено");
  const m = await loadMembership(ctx, msg.conversationId);
  const full = await db.message.findUniqueOrThrow({ where: { id: messageId }, include: messageInclude });
  return { m, msg: full };
}

export async function editMessage(ctx: AuthCtx, messageId: string, body: string) {
  const { m, msg } = await loadMessage(ctx, messageId);
  if (!canEditMessage(msg, ctx.user.id)) throw forbidden("Редактировать можно только своё сообщение в течение суток");
  if (m.conversation.archivedAt) throw forbidden("Чат в архиве: только чтение");
  const text = body.replace(/\r\n/g, "\n").trim();
  if (!text && !msg.attachments.length) throw badRequest("Пустое сообщение");
  if (text.length > MAX_BODY) throw badRequest(`Сообщение длиннее ${MAX_BODY} символов`);
  const updated = await db.message.update({ where: { id: messageId }, data: { body: text, editedAt: new Date() }, include: messageInclude });
  publish(memberIds(m), { type: "message", conversationId: m.conversationId, messageId });
  return presentMessage(updated, ctx, m.conversation.members);
}

export async function deleteMessage(ctx: AuthCtx, messageId: string) {
  const { m, msg } = await loadMessage(ctx, messageId);
  const moderator = can(ctx, "messenger.moderate");
  if (!canDeleteMessage(msg, ctx.user.id, moderator)) throw forbidden("Удалить можно своё сообщение; чужие — только модератор");
  await db.message.update({ where: { id: messageId }, data: { deletedAt: new Date(), deletedById: ctx.user.id, pinnedAt: null } });
  if (msg.authorId !== ctx.user.id) {
    await audit(ctx, "message.moderated", "message", messageId, { summary: `Удалено сообщение ${msg.author?.name ?? ""} в чате «${m.conversation.title ?? "личный"}»`, before: { body: msg.body } });
  }
  publish(memberIds(m), { type: "message", conversationId: m.conversationId, messageId });
  return { ok: true };
}

export async function pinMessage(ctx: AuthCtx, messageId: string, pinned: boolean) {
  const { m, msg } = await loadMessage(ctx, messageId);
  if (!canPin(m.conversation, m, ruleUser(ctx))) throw forbidden("Закреплять сообщения в этом чате могут модераторы и управляющие");
  if (msg.deletedAt) throw badRequest("Сообщение удалено");
  await db.message.update({ where: { id: messageId }, data: pinned ? { pinnedAt: new Date(), pinnedById: ctx.user.id } : { pinnedAt: null, pinnedById: null } });
  publish(memberIds(m), { type: "message", conversationId: m.conversationId, messageId });
  return { ok: true };
}

/** Отметить прочитанным всё до последнего сообщения чата. */
export async function markRead(ctx: AuthCtx, id: string) {
  const m = await loadMembership(ctx, id);
  const last = await db.message.findFirst({ where: { conversationId: id }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
  if (!last || (m.lastReadAt && m.lastReadAt >= last.createdAt)) return { ok: true, changed: false };
  await db.conversationMember.update({ where: { conversationId_userId: { conversationId: id, userId: ctx.user.id } }, data: { lastReadAt: last.createdAt } });
  publish(memberIds(m), { type: "read", conversationId: id });
  return { ok: true, changed: true };
}

export async function setMuted(ctx: AuthCtx, id: string, muted: boolean) {
  await loadMembership(ctx, id);
  await db.conversationMember.update({ where: { conversationId_userId: { conversationId: id, userId: ctx.user.id } }, data: { muted } });
  return { ok: true };
}

/** Личный чат с коллегой: один на пару, создаётся при первом обращении. */
export async function openDirect(ctx: AuthCtx, userId: string) {
  assertPerm(ctx, "messenger.use");
  if (userId === ctx.user.id) throw badRequest("Нельзя написать самому себе");
  const peer = await db.user.findUnique({ where: { id: userId }, select: { id: true, isActive: true, role: true, permissions: true } });
  if (!peer || !peer.isActive) throw notFound("Сотрудник не найден или не работает");
  if (!resolvePermissions(peer.role as RoleCode, peer.permissions).has("messenger.use")) throw forbidden("У сотрудника нет доступа к мессенджеру");
  const key = directKey(ctx.user.id, userId);
  const existing = await db.conversation.findUnique({ where: { directKey: key } });
  if (existing) return { id: existing.id, created: false };
  const conv = await db.conversation.upsert({
    where: { directKey: key },
    create: { kind: "DIRECT", directKey: key, createdById: ctx.user.id, members: { create: [{ userId: ctx.user.id }, { userId }] } },
    update: {},
  });
  publish([ctx.user.id, userId], { type: "conversation", conversationId: conv.id });
  return { id: conv.id, created: true };
}

// ── Поиск ──

export async function searchMessages(ctx: AuthCtx, q: string, conversationId?: string) {
  assertPerm(ctx, "messenger.use");
  const term = q.trim();
  if (term.length < 2) return [];
  if (conversationId) await loadMembership(ctx, conversationId);
  const rows = await db.message.findMany({
    where: {
      deletedAt: null,
      body: { contains: term, mode: "insensitive" },
      conversation: { members: { some: { userId: ctx.user.id } } },
      ...(conversationId ? { conversationId } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: 30,
    include: { author: { select: { name: true } }, conversation: { select: { id: true, kind: true, title: true, members: { select: { user: { select: { id: true, name: true } } } } } } },
  });
  return rows.map((r) => {
    const peer = r.conversation.kind === "DIRECT" ? r.conversation.members.find((x) => x.user.id !== ctx.user.id)?.user.name : null;
    const i = r.body.toLowerCase().indexOf(term.toLowerCase());
    const start = Math.max(0, i - 40);
    return {
      id: r.id, conversationId: r.conversationId, conversationTitle: peer ?? r.conversation.title ?? "Чат", author: r.author?.name ?? null,
      at: r.createdAt.toISOString(), snippet: (start > 0 ? "…" : "") + r.body.slice(start, start + 160),
    };
  });
}

// ── Вложения ──

export async function downloadAttachment(ctx: AuthCtx, id: string) {
  assertPerm(ctx, "messenger.use");
  const a = await db.messageAttachment.findUnique({ where: { id }, include: { message: { select: { conversationId: true, deletedAt: true } } } });
  if (!a || a.message.deletedAt) throw notFound("Файл не найден");
  await loadMembership(ctx, a.message.conversationId);
  const full = path.join(/*turbopackIgnore: true*/ uploadDir(), a.storageKey);
  if (!full.startsWith(uploadDir() + path.sep)) throw notFound();
  const data = await readFile(full).catch(() => null);
  if (!data) throw notFound("Файл отсутствует в хранилище");
  return { attachment: a, data };
}

// ── Модерация: группы и каналы ──

function assertModerator(ctx: AuthCtx) {
  assertPerm(ctx, "messenger.use", "messenger.moderate");
}

export async function adminListConversations(ctx: AuthCtx) {
  assertModerator(ctx);
  const rows = await db.conversation.findMany({
    where: { kind: { in: ["GROUP", "CHANNEL"] } },
    include: { _count: { select: { members: true, messages: true } }, members: { where: { userId: ctx.user.id }, select: { userId: true } } },
    orderBy: [{ archivedAt: { sort: "asc", nulls: "first" } }, { title: "asc" }],
  });
  return rows.map((c) => ({ id: c.id, kind: c.kind as ConversationKind, title: c.title ?? "Без названия", auto: !!c.autoKey, archived: !!c.archivedAt, members: c._count.members, messages: c._count.messages, joined: c.members.length > 0 }));
}

export async function createGroup(ctx: AuthCtx, input: { kind: "GROUP" | "CHANNEL"; title: string; description?: string | null; memberIds: string[] }) {
  assertModerator(ctx);
  const ids = [...new Set([ctx.user.id, ...input.memberIds])];
  const valid = await db.user.findMany({ where: { id: { in: ids }, isActive: true }, select: { id: true } });
  const conv = await db.conversation.create({
    data: {
      kind: input.kind, title: input.title.trim(), description: input.description?.trim() || null, createdById: ctx.user.id,
      members: { create: valid.map((u) => ({ userId: u.id, role: u.id === ctx.user.id ? "ADMIN" : "MEMBER" })) },
    },
  });
  await audit(ctx, "conversation.created", "conversation", conv.id, { summary: conv.title ?? undefined, after: { kind: conv.kind, members: valid.length } });
  publish(valid.map((u) => u.id), { type: "conversation", conversationId: conv.id });
  return { id: conv.id };
}

async function loadManaged(ctx: AuthCtx, id: string) {
  assertModerator(ctx);
  const conv = await db.conversation.findUnique({ where: { id }, include: { members: true } });
  if (!conv || conv.kind === "DIRECT") throw notFound("Чат не найден");
  return conv;
}

export async function updateConversation(ctx: AuthCtx, id: string, input: { title?: string; description?: string | null; archived?: boolean }) {
  const conv = await loadManaged(ctx, id);
  if (conv.autoKey && input.title !== undefined && input.title !== conv.title) throw badRequest("Название автоматического чата берётся из точки, отдела или смены");
  const updated = await db.conversation.update({
    where: { id },
    data: {
      ...(input.title !== undefined ? { title: input.title.trim() } : {}),
      ...(input.description !== undefined ? { description: input.description?.trim() || null } : {}),
      ...(input.archived !== undefined ? { archivedAt: input.archived ? new Date() : null } : {}),
    },
  });
  await audit(ctx, "conversation.updated", "conversation", id, { summary: updated.title ?? undefined, before: { title: conv.title, archived: !!conv.archivedAt }, after: { title: updated.title, archived: !!updated.archivedAt } });
  publish(conv.members.map((m) => m.userId), { type: "conversation", conversationId: id });
  return { ok: true };
}

export async function addMembers(ctx: AuthCtx, id: string, userIds: string[]) {
  const conv = await loadManaged(ctx, id);
  const valid = await db.user.findMany({ where: { id: { in: userIds }, isActive: true }, select: { id: true, name: true } });
  await db.conversationMember.createMany({ data: valid.map((u) => ({ conversationId: id, userId: u.id })), skipDuplicates: true });
  await audit(ctx, "conversation.members_added", "conversation", id, { summary: `${conv.title}: ${valid.map((u) => u.name).join(", ")}` });
  publish([...conv.members.map((m) => m.userId), ...valid.map((u) => u.id)], { type: "conversation", conversationId: id });
  return { added: valid.length };
}

export async function removeMember(ctx: AuthCtx, id: string, userId: string) {
  const conv = await loadManaged(ctx, id);
  const member = conv.members.find((m) => m.userId === userId);
  if (!member) throw notFound("Участник не найден");
  if (member.auto) throw badRequest("Участника автоматического чата определяет его роль и точка в карточке сотрудника");
  await db.conversationMember.delete({ where: { conversationId_userId: { conversationId: id, userId } } });
  await audit(ctx, "conversation.member_removed", "conversation", id, { summary: `${conv.title}: ${userId}` });
  publish(conv.members.map((m) => m.userId), { type: "conversation", conversationId: id });
  return { ok: true };
}

export async function setMemberRole(ctx: AuthCtx, id: string, userId: string, role: "MEMBER" | "ADMIN") {
  const conv = await loadManaged(ctx, id);
  if (!conv.members.some((m) => m.userId === userId)) throw notFound("Участник не найден");
  await db.conversationMember.update({ where: { conversationId_userId: { conversationId: id, userId } }, data: { role } });
  await audit(ctx, "conversation.member_role", "conversation", id, { summary: `${conv.title}: ${userId} → ${role}` });
  return { ok: true };
}

/** Модератор вступает в группу или канал, чтобы модерировать (личные чаты недоступны никому, кроме участников). */
export async function joinConversation(ctx: AuthCtx, id: string) {
  await loadManaged(ctx, id);
  await db.conversationMember.upsert({ where: { conversationId_userId: { conversationId: id, userId: ctx.user.id } }, create: { conversationId: id, userId: ctx.user.id, role: "ADMIN" }, update: {} });
  await audit(ctx, "conversation.joined", "conversation", id, {});
  return { ok: true };
}

/** Новые сообщения для глобального поиска системы. */
export async function searchForGlobal(ctx: AuthCtx, q: string) {
  if (!can(ctx, "messenger.use")) return [];
  return (await searchMessages(ctx, q)).slice(0, 5);
}
