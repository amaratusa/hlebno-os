import { z } from "zod";
import { defineRoute as r, type RouteDef } from "./router";
import * as chat from "../services/messenger";
import { subscribe, type ChatEvent } from "../messenger-bus";
import { assertPerm } from "../auth/context";
import { db } from "../db";
import { isDemo } from "../demo";
import { badRequest } from "../errors";
import { MAX_BODY, MAX_FILES, MAX_FILE_BYTES } from "@/lib/messenger";

const id = z.string().min(1).max(40);

/** Тело сообщения: JSON { body, replyToId } или multipart (body, replyToId, files[]). */
async function readMessageInput(req: Request) {
  const type = req.headers.get("content-type") ?? "";
  if (type.includes("multipart/form-data")) {
    const len = Number(req.headers.get("content-length") ?? 0);
    if (len > MAX_FILES * MAX_FILE_BYTES + 1_000_000) throw badRequest("Слишком большой запрос: не больше 5 файлов по 10 МБ");
    const form = await req.formData();
    const files: chat.IncomingFile[] = [];
    for (const f of form.getAll("files")) {
      if (!(f instanceof File)) continue;
      if (f.size > MAX_FILE_BYTES) throw badRequest(`Файл больше 10 МБ: ${f.name}`);
      files.push({ name: f.name, type: f.type, size: f.size, data: new Uint8Array(await f.arrayBuffer()) });
    }
    return { body: String(form.get("body") ?? "").slice(0, MAX_BODY + 1), replyToId: (form.get("replyToId") as string | null) || null, files };
  }
  const text = await req.text();
  if (text.length > 100_000) throw badRequest("Слишком большой запрос");
  let raw: unknown = {};
  try { raw = text ? JSON.parse(text) : {}; } catch { throw badRequest("Некорректный JSON"); }
  const p = z.object({ body: z.string().max(MAX_BODY + 1).default(""), replyToId: id.nullish() }).parse(raw);
  return { body: p.body, replyToId: p.replyToId ?? null, files: [] };
}

/** Поток событий (SSE): клиенту приходят только события чатов, в которых он состоит. */
function stream(req: Request, userId: string) {
  // На serverless (демо-стенд) шина событий в памяти не общая между экземплярами: 204 — EventSource
  // не переподключается, интерфейс обновляется опросом.
  if (isDemo() || process.env.MESSENGER_SSE === "off") return new Response(null, { status: 204 });
  const enc = new TextEncoder();
  let cleanup = () => {};
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (chunk: string) => { try { controller.enqueue(enc.encode(chunk)); } catch { cleanup(); } };
      send(`retry: 5000\nevent: ready\ndata: {}\n\n`);
      const off = subscribe(userId, (e: ChatEvent) => send(`event: chat\ndata: ${JSON.stringify(e)}\n\n`));
      // Пинг и проверка, что сотрудник всё ещё активен (уволенный теряет доступ без перезагрузки).
      const timer = setInterval(async () => {
        const u = await db.user.findUnique({ where: { id: userId }, select: { isActive: true } }).catch(() => null);
        if (!u?.isActive) { send(`event: revoked\ndata: {}\n\n`); cleanup(); return; }
        send(`: ping\n\n`);
      }, 25_000);
      cleanup = () => {
        clearInterval(timer);
        off();
        try { controller.close(); } catch { /* уже закрыт */ }
        cleanup = () => {};
      };
      req.signal.addEventListener("abort", () => cleanup());
    },
    cancel() { cleanup(); },
  });
  return new Response(body, { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" } });
}

export const messengerRoutes: RouteDef[] = [
  r({ method: "GET", path: "/messenger/conversations", tag: "Messenger", summary: "Мои чаты с непрочитанными", handler: ({ ctx }) => chat.listConversations(ctx) }),
  r({ method: "GET", path: "/messenger/unread", tag: "Messenger", summary: "Счётчик непрочитанных", handler: ({ ctx }) => chat.unreadSummary(ctx) }),
  r({ method: "GET", path: "/messenger/contacts", tag: "Messenger", summary: "Коллеги для личных сообщений", handler: ({ ctx }) => chat.listContacts(ctx) }),
  r({ method: "GET", path: "/messenger/search", tag: "Messenger", summary: "Поиск по сообщениям (?q=, ?conversationId=)", handler: ({ ctx, query }) => chat.searchMessages(ctx, (query.get("q") ?? "").slice(0, 100), query.get("conversationId") ?? undefined) }),
  r({
    method: "GET", path: "/messenger/stream", tag: "Messenger", summary: "Поток событий (Server-Sent Events)",
    handler: async ({ ctx, req }) => { assertPerm(ctx, "messenger.use"); return stream(req, ctx.user.id); },
  }),
  r({ method: "POST", path: "/messenger/direct", tag: "Messenger", summary: "Открыть личный чат", body: z.object({ userId: id }), handler: ({ ctx, body }) => chat.openDirect(ctx, body.userId) }),
  r({ method: "GET", path: "/messenger/conversations/:id", tag: "Messenger", summary: "Чат: участники, закреплённые, права", handler: ({ ctx, params }) => chat.getConversation(ctx, params.id) }),
  r({
    method: "GET", path: "/messenger/conversations/:id/messages", tag: "Messenger", summary: "Сообщения (?before=, ?after=, ?around=, ?limit=)",
    handler: ({ ctx, params, query }) => chat.listMessages(ctx, params.id, { before: query.get("before") ?? undefined, after: query.get("after") ?? undefined, around: query.get("around") ?? undefined, limit: query.get("limit") ? Number(query.get("limit")) : undefined }),
  }),
  r({
    method: "POST", path: "/messenger/conversations/:id/messages", tag: "Messenger", summary: "Отправить сообщение (JSON или multipart с files[])", multipart: true, created: true,
    handler: async ({ ctx, params, req }) => chat.sendMessage(ctx, params.id, await readMessageInput(req)),
  }),
  r({ method: "POST", path: "/messenger/conversations/:id/read", tag: "Messenger", summary: "Отметить прочитанным", handler: ({ ctx, params }) => chat.markRead(ctx, params.id) }),
  r({ method: "POST", path: "/messenger/conversations/:id/mute", tag: "Messenger", summary: "Без звука / со звуком", body: z.object({ muted: z.boolean() }), handler: ({ ctx, params, body }) => chat.setMuted(ctx, params.id, body.muted) }),
  r({ method: "PATCH", path: "/messenger/messages/:id", tag: "Messenger", summary: "Изменить своё сообщение", body: z.object({ body: z.string().max(MAX_BODY + 1) }), handler: ({ ctx, params, body }) => chat.editMessage(ctx, params.id, body.body) }),
  r({ method: "DELETE", path: "/messenger/messages/:id", tag: "Messenger", summary: "Удалить сообщение (автор или модератор)", handler: ({ ctx, params }) => chat.deleteMessage(ctx, params.id) }),
  r({ method: "POST", path: "/messenger/messages/:id/pin", tag: "Messenger", summary: "Закрепить / открепить", body: z.object({ pinned: z.boolean() }), handler: ({ ctx, params, body }) => chat.pinMessage(ctx, params.id, body.pinned) }),
  r({
    method: "GET", path: "/messenger/attachments/:id", tag: "Messenger", summary: "Файл из сообщения",
    handler: async ({ ctx, params, query }) => {
      const { attachment, data } = await chat.downloadAttachment(ctx, params.id);
      const inline = attachment.mimeType.startsWith("image/") && query.get("download") !== "1";
      return new Response(new Uint8Array(data), {
        headers: {
          "Content-Type": attachment.mimeType,
          "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="file"; filename*=UTF-8''${encodeURIComponent(attachment.fileName)}`,
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
          "Cache-Control": "private, max-age=3600",
        },
      });
    },
  }),
  // ── Модерация ──
  r({ method: "GET", path: "/messenger/admin/conversations", tag: "Messenger", summary: "Все группы и каналы (модератор)", handler: ({ ctx }) => chat.adminListConversations(ctx) }),
  r({ method: "POST", path: "/messenger/admin/sync", tag: "Messenger", summary: "Пересобрать автоматические чаты (модератор)", handler: async ({ ctx }) => { assertPerm(ctx, "messenger.moderate"); return chat.syncAutoConversations(); } }),
  r({
    method: "POST", path: "/messenger/groups", tag: "Messenger", summary: "Создать группу или канал (модератор)", created: true,
    body: z.object({ kind: z.enum(["GROUP", "CHANNEL"]), title: z.string().trim().min(1).max(80), description: z.string().max(300).nullish(), memberIds: z.array(id).max(500).default([]) }),
    handler: ({ ctx, body }) => chat.createGroup(ctx, body),
  }),
  r({
    method: "PATCH", path: "/messenger/groups/:id", tag: "Messenger", summary: "Изменить или архивировать группу (модератор)",
    body: z.object({ title: z.string().trim().min(1).max(80).optional(), description: z.string().max(300).nullish(), archived: z.boolean().optional() }),
    handler: ({ ctx, params, body }) => chat.updateConversation(ctx, params.id, body),
  }),
  r({ method: "POST", path: "/messenger/groups/:id/members", tag: "Messenger", summary: "Добавить участников (модератор)", body: z.object({ userIds: z.array(id).min(1).max(500) }), handler: ({ ctx, params, body }) => chat.addMembers(ctx, params.id, body.userIds) }),
  r({ method: "DELETE", path: "/messenger/groups/:id/members/:userId", tag: "Messenger", summary: "Убрать участника (модератор)", handler: ({ ctx, params }) => chat.removeMember(ctx, params.id, params.userId) }),
  r({ method: "PATCH", path: "/messenger/groups/:id/members/:userId", tag: "Messenger", summary: "Роль участника (модератор)", body: z.object({ role: z.enum(["MEMBER", "ADMIN"]) }), handler: ({ ctx, params, body }) => chat.setMemberRole(ctx, params.id, params.userId, body.role) }),
  r({ method: "POST", path: "/messenger/groups/:id/join", tag: "Messenger", summary: "Вступить в группу для модерации", handler: ({ ctx, params }) => chat.joinConversation(ctx, params.id) }),
];
