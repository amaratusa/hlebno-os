"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  BellOff, CalendarClock, Check, CheckCheck, Copy, CornerUpLeft, FileText, Megaphone, MoreHorizontal, Paperclip, Pencil, Pin, PinOff, SendHorizontal, Store, Trash2, Users, X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Pill } from "@/components/kit/page";
import { ROLE_LABELS } from "@/lib/labels";
import { ANNOUNCEMENTS_KEY, ATTACHMENT_MIME, MAX_BODY, MAX_FILES, MAX_FILE_BYTES } from "@/lib/messenger";
import { cn } from "@/lib/utils";
import { fileSize, initials, listTime, timeOf, type ConvItem, type Msg } from "./types";

export function ConvAvatar({ c, size = "md" }: { c: Pick<ConvItem, "kind" | "autoKey" | "title" | "peer">; size?: "md" | "sm" }) {
  const cls = cn("grid shrink-0 place-items-center rounded-full font-semibold", size === "md" ? "size-9 text-[12px]" : "size-7 text-[11px]");
  if (c.kind === "DIRECT") {
    return <span className={cn(cls, "bg-accent text-accent-foreground", c.peer && !c.peer.isActive && "opacity-50")} aria-hidden>{initials(c.title)}</span>;
  }
  const Icon = c.autoKey === ANNOUNCEMENTS_KEY || c.kind === "CHANNEL" ? Megaphone : c.autoKey?.startsWith("outlet:") ? Store : c.autoKey?.startsWith("shift:") ? CalendarClock : Users;
  return (
    <span className={cn(cls, c.autoKey === ANNOUNCEMENTS_KEY ? "bg-olive text-olive-foreground" : "bg-olive-soft text-accent-foreground")} aria-hidden>
      <Icon className={size === "md" ? "size-4" : "size-3.5"} />
    </span>
  );
}

export function ConversationRow({ c, active, onSelect }: { c: ConvItem; active: boolean; onSelect: () => void }) {
  const preview = c.lastMessage ? `${c.lastMessage.mine ? "Вы: " : c.kind !== "DIRECT" && c.lastMessage.author ? `${c.lastMessage.author.split(" ")[0]}: ` : ""}${c.lastMessage.text}` : c.kind === "DIRECT" ? "Напишите первое сообщение" : `${c.memberCount} участн.`;
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={active ? "true" : undefined}
      className={cn("flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-muted", active && "bg-muted", c.archived && "opacity-70")}
    >
      <ConvAvatar c={c} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className={cn("truncate text-[13px]", c.unread ? "font-semibold" : "font-medium")}>{c.title}</span>
          {c.muted && <BellOff className="size-3 shrink-0 text-muted-foreground" aria-label="Без звука" />}
          {c.archived && <Pill className="shrink-0">архив</Pill>}
          <span className="num ml-auto shrink-0 text-[11px] text-muted-foreground">{c.lastMessage ? listTime(c.lastMessage.at) : ""}</span>
        </span>
        <span className="mt-0.5 flex items-center gap-2">
          <span className={cn("truncate text-xs", c.unread ? "text-foreground" : "text-muted-foreground")}>{preview}</span>
          {c.unread > 0 && (
            <span className={cn("num ml-auto shrink-0 rounded-full px-1.5 text-[11px] leading-[18px] font-semibold", c.muted ? "bg-muted-foreground/30 text-foreground" : "bg-olive text-olive-foreground")} aria-label={`Непрочитано: ${c.unread}`}>
              {c.unread > 99 ? "99+" : c.unread}
            </span>
          )}
        </span>
      </span>
    </button>
  );
}

function Attachments({ items, mine }: { items: Msg["attachments"]; mine: boolean }) {
  if (!items.length) return null;
  const images = items.filter((a) => a.mimeType.startsWith("image/"));
  const files = items.filter((a) => !a.mimeType.startsWith("image/"));
  return (
    <div className="mt-1 flex flex-col gap-1.5">
      {images.length > 0 && (
        <div className={cn("grid gap-1", images.length > 1 ? "grid-cols-2" : "grid-cols-1")}>
          {images.map((a) => (
            <a key={a.id} href={`/api/v1/messenger/attachments/${a.id}`} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-md border bg-muted">
              {/* eslint-disable-next-line @next/next/no-img-element -- файл отдаётся API с проверкой доступа, оптимизатор Next не подходит */}
              <img src={`/api/v1/messenger/attachments/${a.id}`} alt={a.fileName} loading="lazy" className="max-h-56 w-full object-cover" />
            </a>
          ))}
        </div>
      )}
      {files.map((a) => (
        <a key={a.id} href={`/api/v1/messenger/attachments/${a.id}?download=1`} className={cn("flex items-center gap-2 rounded-md border px-2 py-1.5 text-xs hover:bg-muted", mine ? "bg-background/60" : "bg-background")}>
          <FileText className="size-4 shrink-0 text-olive" />
          <span className="min-w-0 flex-1 truncate font-medium">{a.fileName}</span>
          <span className="num shrink-0 text-muted-foreground">{fileSize(a.sizeBytes)}</span>
        </a>
      ))}
    </div>
  );
}

export function MessageBubble({
  m, showAuthor, highlight, canPin, onReply, onEdit, onDelete, onPin, onJump,
}: {
  m: Msg; showAuthor: boolean; highlight: boolean; canPin: boolean;
  onReply: () => void; onEdit: () => void; onDelete: () => void; onPin: () => void; onJump: (id: string) => void;
}) {
  const readAll = m.recipients > 0 && m.readBy >= m.recipients;
  const readSome = m.readBy > 0;
  return (
    <div id={`msg-${m.id}`} className={cn("group flex gap-2", m.mine ? "justify-end" : "justify-start", showAuthor ? "mt-3" : "mt-0.5")}>
      {!m.mine && (
        <span className={cn("mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-accent text-[10px] font-semibold text-accent-foreground", !showAuthor && "invisible")} aria-hidden>
          {initials(m.author?.name ?? "Система")}
        </span>
      )}
      <div className={cn("flex max-w-[82%] items-start gap-1 sm:max-w-[68%]", m.mine && "flex-row-reverse")}>
        <div
          className={cn(
            "min-w-0 rounded-2xl px-3 py-2 text-sm shadow-xs transition-[box-shadow,background-color] duration-700",
            m.mine ? "rounded-tr-md bg-olive-soft" : "rounded-tl-md border bg-card",
            m.deleted && "border border-dashed bg-transparent text-muted-foreground italic shadow-none",
            highlight && "ring-2 ring-olive",
          )}
        >
          {showAuthor && !m.mine && (
            <div className="mb-0.5 flex items-baseline gap-1.5 text-xs">
              <span className="font-semibold text-olive">{m.author?.name ?? "Система"}</span>
              {m.author && <span className="text-muted-foreground">{ROLE_LABELS[m.author.role]}</span>}
            </div>
          )}
          {m.replyTo && !m.deleted && (
            <button type="button" onClick={() => onJump(m.replyTo!.id)} className="mb-1 block w-full border-l-2 border-olive pl-2 text-left text-xs text-muted-foreground hover:text-foreground">
              <span className="block font-medium text-foreground/80">{m.replyTo.author ?? "Сообщение"}</span>
              <span className="line-clamp-2">{m.replyTo.body}</span>
            </button>
          )}
          {m.deleted ? (
            <span className="text-[13px]">Сообщение удалено</span>
          ) : (
            m.body && <p className="text-[13.5px] leading-[1.45] break-words whitespace-pre-wrap">{m.body}</p>
          )}
          <Attachments items={m.attachments} mine={m.mine} />
          <div className="mt-0.5 flex items-center justify-end gap-1 text-[10.5px] text-muted-foreground">
            {m.pinned && <Pin className="size-3" aria-label="Закреплено" />}
            {m.editedAt && !m.deleted && <span>изм.</span>}
            <span className="num">{timeOf(m.createdAt)}</span>
            {m.mine && !m.deleted && (
              <span title={m.recipients ? `Прочитали ${m.readBy} из ${m.recipients}` : "Отправлено"} aria-label={readSome ? `Прочитали ${m.readBy} из ${m.recipients}` : "Отправлено"}>
                {readSome ? <CheckCheck className={cn("size-3.5", readAll ? "text-olive" : "")} /> : <Check className="size-3.5" />}
              </span>
            )}
          </div>
        </div>
        {!m.deleted && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-xs" className="mt-1 opacity-60 group-hover:opacity-100 focus-visible:opacity-100 md:opacity-0 data-[state=open]:opacity-100" aria-label="Действия с сообщением">
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align={m.mine ? "end" : "start"} className="w-48">
              <DropdownMenuItem onSelect={onReply}><CornerUpLeft /> Ответить</DropdownMenuItem>
              {m.body && <DropdownMenuItem onSelect={() => navigator.clipboard?.writeText(m.body)}><Copy /> Копировать текст</DropdownMenuItem>}
              {m.can.edit && <DropdownMenuItem onSelect={onEdit}><Pencil /> Изменить</DropdownMenuItem>}
              {canPin && <DropdownMenuItem onSelect={onPin}>{m.pinned ? <><PinOff /> Открепить</> : <><Pin /> Закрепить</>}</DropdownMenuItem>}
              {m.can.delete && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onSelect={onDelete}><Trash2 /> {m.mine ? "Удалить" : "Удалить (модерация)"}</DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </div>
  );
}

export interface ComposerState { text: string; files: File[] }

export function Composer({
  disabledReason, replyTo, editing, onCancelReply, onCancelEdit, onSend, initialText,
}: {
  disabledReason: string | null;
  replyTo: Msg | null;
  editing: Msg | null;
  initialText: string;
  onCancelReply: () => void;
  onCancelEdit: () => void;
  onSend: (s: ComposerState) => Promise<boolean>;
}) {
  const [text, setText] = useState(initialText);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing || replyTo) ref.current?.focus();
  }, [editing, replyTo]);

  if (disabledReason) {
    return <div className="border-t px-4 py-3 text-center text-xs text-muted-foreground">{disabledReason}</div>;
  }

  function addFiles(list: FileList | null) {
    if (!list) return;
    const next = [...files];
    for (const f of Array.from(list)) {
      if (!(ATTACHMENT_MIME as readonly string[]).includes(f.type)) { setError(`«${f.name}»: можно только фото и PDF`); continue; }
      if (f.size > MAX_FILE_BYTES) { setError(`«${f.name}» больше 10 МБ`); continue; }
      if (next.length >= MAX_FILES) { setError(`Не больше ${MAX_FILES} файлов`); break; }
      next.push(f);
    }
    setFiles(next);
  }

  async function submit() {
    if (busy) return;
    if (!text.trim() && !files.length) return;
    setBusy(true);
    setError(null);
    const ok = await onSend({ text, files });
    setBusy(false);
    if (ok) {
      setText("");
      setFiles([]);
      ref.current?.focus();
    }
  }

  function onKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
    }
    if (e.key === "Escape") {
      if (editing) onCancelEdit();
      else if (replyTo) onCancelReply();
    }
  }

  const banner = editing ? { icon: <Pencil className="size-3.5" />, title: "Редактирование", body: editing.body, cancel: onCancelEdit }
    : replyTo ? { icon: <CornerUpLeft className="size-3.5" />, title: `Ответ: ${replyTo.author?.name ?? "сообщение"}`, body: replyTo.body || "Вложение", cancel: onCancelReply } : null;

  return (
    <div className="border-t bg-card/60 px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:px-3">
      {banner && (
        <div className="mb-2 flex items-center gap-2 rounded-md border-l-2 border-olive bg-muted px-2 py-1 text-xs">
          <span className="text-olive">{banner.icon}</span>
          <span className="min-w-0 flex-1"><span className="font-medium">{banner.title}</span> <span className="text-muted-foreground">{banner.body.slice(0, 120)}</span></span>
          <Button variant="ghost" size="icon-xs" onClick={banner.cancel} aria-label="Отменить"><X /></Button>
        </div>
      )}
      {files.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {files.map((f, i) => (
            <span key={i} className="flex max-w-[220px] items-center gap-1.5 rounded-md border bg-background px-2 py-1 text-xs">
              <FileText className="size-3.5 shrink-0 text-olive" />
              <span className="truncate">{f.name}</span>
              <span className="num shrink-0 text-muted-foreground">{fileSize(f.size)}</span>
              <button type="button" onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label={`Убрать ${f.name}`} className="text-muted-foreground hover:text-foreground"><X className="size-3" /></button>
            </span>
          ))}
        </div>
      )}
      {error && <div className="mb-1.5 text-xs text-destructive" role="alert">{error}</div>}
      <div className="flex items-end gap-1.5">
        {!editing && (
          <>
            <input ref={fileRef} type="file" multiple accept={ATTACHMENT_MIME.join(",")} className="hidden" onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
            <Button variant="ghost" size="icon" onClick={() => fileRef.current?.click()} aria-label="Прикрепить фото или PDF" title="Фото или PDF, до 10 МБ">
              <Paperclip />
            </Button>
          </>
        )}
        <Textarea
          ref={ref}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
          onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); addFiles(e.clipboardData.files); } }}
          maxLength={MAX_BODY}
          rows={1}
          placeholder={editing ? "Измените сообщение" : "Сообщение"}
          aria-label="Текст сообщения"
          className="max-h-40 min-h-9 resize-none rounded-xl bg-background py-2"
        />
        <Button size="icon" onClick={() => void submit()} disabled={busy || (!text.trim() && !files.length)} aria-label={editing ? "Сохранить" : "Отправить"} className="shrink-0 rounded-full">
          {editing ? <Check /> : <SendHorizontal />}
        </Button>
      </div>
      <div className="mt-1 hidden px-11 text-[10.5px] text-muted-foreground sm:block">Enter — отправить, Shift+Enter — новая строка</div>
    </div>
  );
}
