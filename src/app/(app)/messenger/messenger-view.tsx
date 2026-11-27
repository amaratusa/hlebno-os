"use client";

import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { ArrowDown, ChevronLeft, Info, MessageSquarePlus, Pin, Search, Settings2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/kit/page";
import { useConfirm } from "@/components/kit/confirm";
import { api } from "@/lib/api-client";
import { ROLE_LABELS } from "@/lib/labels";
import { cn } from "@/lib/utils";
import { Composer, ConvAvatar, ConversationRow, MessageBubble, type ComposerState } from "./parts";
import { InfoSheet, ManageDialog, NewChatDialog } from "./dialogs";
import { CHAT_EVENT, dayKey, dayLabel, listTime, type Contact, type ConvDetails, type ConvItem, type Msg, type SearchHit } from "./types";

const err = (e: unknown) => toast.error(e instanceof Error ? e.message : "Ошибка");

/** Высота области мессенджера: от верхнего края до низа окна, без прокрутки страницы. */
function useFillHeight() {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      const top = el.getBoundingClientRect().top + window.scrollY;
      const bottom = window.innerWidth >= 640 ? 24 : 0;
      el.style.height = `${Math.max(420, window.innerHeight - top - bottom)}px`;
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  return ref;
}

export function MessengerView(props: {
  me: { id: string; name: string };
  moderator: boolean;
  initialConversations: ConvItem[];
  contacts: Contact[];
  initialId: string | null;
  initialMessageId: string | null;
}) {
  const { moderator, contacts } = props;
  const confirm = useConfirm();
  const box = useFillHeight();
  const [convs, setConvs] = useState(props.initialConversations);
  const [selected, setSelected] = useState<string | null>(props.initialId);
  const [details, setDetails] = useState<ConvDetails | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [listQ, setListQ] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [inSearch, setInSearch] = useState<{ open: boolean; q: string; hits: SearchHit[] }>({ open: false, q: "", hits: [] });
  const [replyTo, setReplyTo] = useState<Msg | null>(null);
  const [editing, setEditing] = useState<Msg | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const [pendingBelow, setPendingBelow] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  const selectedRef = useRef(selected);
  const atBottomRef = useRef(true);
  useEffect(() => { selectedRef.current = selected; }, [selected]);
  useEffect(() => { atBottomRef.current = atBottom; }, [atBottom]);
  const jumpTo = useRef<string | null>(props.initialMessageId);

  const refreshList = useCallback(async () => {
    try { setConvs(await api<ConvItem[]>("GET", "/messenger/conversations")); } catch { /* сеть: повторим по таймеру */ }
  }, []);

  const scrollToBottom = useCallback((smooth = false) => {
    const el = scroller.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
    setPendingBelow(0);
  }, []);

  const markRead = useCallback(async (id: string) => {
    if (document.visibilityState !== "visible") return;
    try {
      await api("POST", `/messenger/conversations/${id}/read`);
      setConvs((cs) => cs.map((c) => (c.id === id ? { ...c, unread: 0 } : c)));
    } catch { /* не критично */ }
  }, []);

  const flash = useCallback((id: string) => {
    requestAnimationFrame(() => {
      document.getElementById(`msg-${id}`)?.scrollIntoView({ block: "center" });
      setHighlight(id);
      setTimeout(() => setHighlight((h) => (h === id ? null : h)), 1800);
    });
  }, []);

  /** Загрузить чат целиком (или вокруг нужного сообщения). */
  const openConversation = useCallback(async (id: string, around?: string | null) => {
    setLoading(true);
    setReplyTo(null);
    setEditing(null);
    setInSearch({ open: false, q: "", hits: [] });
    try {
      const [d, m] = await Promise.all([
        api<ConvDetails>("GET", `/messenger/conversations/${id}`),
        api<{ messages: Msg[]; hasMore: boolean }>("GET", `/messenger/conversations/${id}/messages${around ? `?around=${around}` : ""}`),
      ]);
      if (selectedRef.current !== id) return;
      setDetails(d);
      setMessages(m.messages);
      setHasMore(m.hasMore);
      requestAnimationFrame(() => (around ? flash(around) : scrollToBottom()));
      void markRead(id);
    } catch (e) {
      err(e);
      setSelected(null);
    } finally {
      setLoading(false);
    }
  }, [flash, markRead, scrollToBottom]);

  // Выбор чата → адрес страницы (?c=) и загрузка.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (selected) url.searchParams.set("c", selected); else url.searchParams.delete("c");
    url.searchParams.delete("m");
    window.history.replaceState(null, "", url.toString());
    if (selected) void openConversation(selected, jumpTo.current);
    else { setDetails(null); setMessages([]); }
    jumpTo.current = null;
  }, [selected, openConversation]);

  /** Обновить последние сообщения выбранного чата (новые, правки, удаления, прочтения). */
  const refreshMessages = useCallback(async (id: string, kind: "message" | "read") => {
    try {
      const m = await api<{ messages: Msg[]; hasMore: boolean }>("GET", `/messenger/conversations/${id}/messages?limit=50`);
      if (selectedRef.current !== id) return;
      let added = 0;
      setMessages((prev) => {
        const byId = new Map(prev.map((x) => [x.id, x]));
        for (const x of m.messages) { if (!byId.has(x.id)) added++; byId.set(x.id, x); }
        return [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      });
      if (kind === "message") {
        if (atBottomRef.current) requestAnimationFrame(() => scrollToBottom(true));
        else if (added) setPendingBelow((n) => n + added);
        void markRead(id);
      }
    } catch { /* повторим по событию или таймеру */ }
  }, [markRead, scrollToBottom]);

  const refreshDetails = useCallback(async (id: string) => {
    try { const d = await api<ConvDetails>("GET", `/messenger/conversations/${id}`); if (selectedRef.current === id) setDetails(d); } catch { /* исключили из чата */ }
  }, []);

  // События из общего SSE-потока оболочки + опрос на случай обрыва.
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null;
    function onEvent(e: Event) {
      const ev = (e as CustomEvent<{ type: string; conversationId: string }>).detail;
      const cur = selectedRef.current;
      if (ev.conversationId && ev.conversationId === cur) {
        if (ev.type === "message") { void refreshMessages(cur, "message"); void refreshDetails(cur); }
        if (ev.type === "read") void refreshMessages(cur, "read");
        if (ev.type === "conversation") void refreshDetails(cur);
      }
      if (t) clearTimeout(t);
      t = setTimeout(() => void refreshList(), 250);
    }
    window.addEventListener(CHAT_EVENT, onEvent);
    const poll = setInterval(() => {
      void refreshList();
      if (selectedRef.current) void refreshMessages(selectedRef.current, "read");
    }, 20_000);
    const onVis = () => { if (document.visibilityState === "visible" && selectedRef.current) void markRead(selectedRef.current); };
    document.addEventListener("visibilitychange", onVis);
    return () => { window.removeEventListener(CHAT_EVENT, onEvent); clearInterval(poll); document.removeEventListener("visibilitychange", onVis); if (t) clearTimeout(t); };
  }, [refreshList, refreshMessages, refreshDetails, markRead]);

  // Поиск по всем чатам из левой панели.
  useEffect(() => {
    const q = listQ.trim();
    if (q.length < 2) return;
    const t = setTimeout(async () => { try { setHits(await api<SearchHit[]>("GET", `/messenger/search?q=${encodeURIComponent(q)}`)); } catch { setHits([]); } }, 250);
    return () => clearTimeout(t);
  }, [listQ]);
  const listHits = listQ.trim().length >= 2 ? hits : [];

  useEffect(() => {
    const q = inSearch.q.trim();
    if (!inSearch.open || q.length < 2 || !selected) return;
    const t = setTimeout(async () => {
      try { const h = await api<SearchHit[]>("GET", `/messenger/search?q=${encodeURIComponent(q)}&conversationId=${selected}`); setInSearch((s) => (s.q === inSearch.q ? { ...s, hits: h } : s)); } catch { /* пусто */ }
    }, 250);
    return () => clearTimeout(t);
  }, [inSearch.q, inSearch.open, selected]);

  async function loadOlder() {
    if (!selected || !messages.length) return;
    const el = scroller.current;
    const prevH = el?.scrollHeight ?? 0;
    try {
      const m = await api<{ messages: Msg[]; hasMore: boolean }>("GET", `/messenger/conversations/${selected}/messages?before=${encodeURIComponent(messages[0].createdAt)}`);
      setMessages((prev) => [...m.messages.filter((x) => !prev.some((p) => p.id === x.id)), ...prev]);
      setHasMore(m.hasMore);
      requestAnimationFrame(() => { if (el) el.scrollTop = el.scrollHeight - prevH; });
    } catch (e) { err(e); }
  }

  async function jump(id: string) {
    if (messages.some((m) => m.id === id)) { flash(id); return; }
    if (!selected) return;
    try {
      const m = await api<{ messages: Msg[]; hasMore: boolean }>("GET", `/messenger/conversations/${selected}/messages?around=${id}`);
      setMessages(m.messages);
      setHasMore(m.hasMore);
      flash(id);
    } catch (e) { err(e); }
  }

  function selectConversation(id: string, messageId?: string) {
    if (id === selected) { if (messageId) void jump(messageId); return; }
    jumpTo.current = messageId ?? null;
    setSelected(id);
  }

  async function send(s: ComposerState): Promise<boolean> {
    if (!selected) return false;
    try {
      if (editing) {
        const updated = await api<Msg>("PATCH", `/messenger/messages/${editing.id}`, { body: s.text });
        setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
        setEditing(null);
        return true;
      }
      let msg: Msg;
      if (s.files.length) {
        const form = new FormData();
        form.append("body", s.text);
        if (replyTo) form.append("replyToId", replyTo.id);
        s.files.forEach((f) => form.append("files", f));
        msg = await api<Msg>("POST", `/messenger/conversations/${selected}/messages`, form);
      } else {
        msg = await api<Msg>("POST", `/messenger/conversations/${selected}/messages`, { body: s.text, replyToId: replyTo?.id ?? null });
      }
      setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
      setReplyTo(null);
      requestAnimationFrame(() => scrollToBottom(true));
      void refreshList();
      return true;
    } catch (e) {
      err(e);
      return false;
    }
  }

  async function remove(m: Msg) {
    const ok = await confirm({ title: "Удалить сообщение?", description: m.mine ? "В чате останется пометка «Сообщение удалено»." : "Сообщение коллеги будет скрыто для всех. Действие попадёт в журнал.", confirmLabel: "Удалить", destructive: true });
    if (!ok) return;
    try {
      await api("DELETE", `/messenger/messages/${m.id}`);
      setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, deleted: true, body: "", attachments: [], pinned: false } : x)));
      if (selected) void refreshDetails(selected);
    } catch (e) { err(e); }
  }

  async function togglePin(m: Msg) {
    try {
      await api("POST", `/messenger/messages/${m.id}/pin`, { pinned: !m.pinned });
      setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, pinned: !m.pinned } : x)));
      if (selected) void refreshDetails(selected);
      toast.success(m.pinned ? "Откреплено" : "Закреплено");
    } catch (e) { err(e); }
  }

  const filtered = useMemo(() => {
    const t = listQ.trim().toLowerCase();
    return t ? convs.filter((c) => c.title.toLowerCase().includes(t)) : convs;
  }, [convs, listQ]);
  const current = convs.find((c) => c.id === selected) ?? null;
  const head = details ?? (current ? { ...current, description: null } : null);
  const disabledReason = !details ? null : details.can.post ? null
    : details.archived ? "Чат в архиве: сообщения можно только читать."
      : details.kind === "CHANNEL" ? "В этом канале пишут руководство и управляющие. Вы получаете объявления."
        : details.kind === "DIRECT" ? "Сотрудник больше не работает в компании — отправка недоступна." : "Отправка недоступна.";
  const subtitle = !head ? "" : head.kind === "DIRECT"
    ? head.peer ? `${ROLE_LABELS[head.peer.role]}${head.peer.isActive ? "" : " · не работает"}` : ""
    : `${head.kind === "CHANNEL" ? "Канал · " : ""}${details?.members.length ?? current?.memberCount ?? 0} участн.${head.archived ? " · архив" : ""}`;

  return (
    <div ref={box} className="-mx-3 -my-5 flex h-[calc(100dvh-3rem)] overflow-hidden border-y bg-card sm:mx-0 sm:my-0 sm:rounded-xl sm:border">
      {/* Список чатов */}
      <aside className={cn("flex w-full min-w-0 flex-col border-r md:w-[320px] md:shrink-0 lg:w-[340px]", selected && "hidden md:flex")}>
        <div className="flex items-center gap-2 px-3 pt-3 pb-2">
          <h1 className="text-lg font-semibold tracking-tight">Мессенджер</h1>
          <div className="ml-auto flex items-center gap-1">
            {moderator && <Button variant="ghost" size="icon-sm" onClick={() => setManageOpen(true)} aria-label="Группы и каналы" title="Группы и каналы"><Settings2 /></Button>}
            <Button variant="outline" size="sm" onClick={() => setNewOpen(true)}><MessageSquarePlus /> Новый чат</Button>
          </div>
        </div>
        <div className="px-3 pb-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input value={listQ} onChange={(e) => setListQ(e.target.value)} placeholder="Поиск по чатам и сообщениям" className="h-8 pl-8" aria-label="Поиск по чатам и сообщениям" />
            {listQ && <button type="button" onClick={() => setListQ("")} aria-label="Очистить поиск" className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground hover:text-foreground"><X className="size-3.5" /></button>}
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
          {filtered.length === 0 && !listHits.length && (
            <EmptyState title={listQ ? "Ничего не нашли" : "Чатов пока нет"} description={listQ ? "Попробуйте другое слово." : "Начните личный чат с коллегой. Чаты точек и отделов появятся, когда сотрудники будут привязаны к учётным записям."} />
          )}
          {filtered.map((c) => <ConversationRow key={c.id} c={c} active={c.id === selected} onSelect={() => selectConversation(c.id)} />)}
          {listHits.length > 0 && (
            <div className="mt-2 border-t pt-2">
              <div className="px-2.5 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground/80 uppercase">Сообщения</div>
              {listHits.map((h) => (
                <button key={h.id} type="button" onClick={() => selectConversation(h.conversationId, h.id)} className="block w-full rounded-lg px-2.5 py-2 text-left hover:bg-muted">
                  <span className="flex items-center gap-2 text-xs"><span className="truncate font-medium">{h.conversationTitle}</span><span className="num ml-auto shrink-0 text-muted-foreground">{listTime(h.at)}</span></span>
                  <span className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{h.author ? `${h.author}: ` : ""}{h.snippet}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </aside>

      {/* Переписка */}
      <section className={cn("min-w-0 flex-1 flex-col bg-background/40", selected ? "flex" : "hidden md:flex")} aria-label="Переписка">
        {!selected || !head ? (
          <div className="grid flex-1 place-items-center">
            <EmptyState icon={<MessageSquarePlus />} title="Выберите чат" description="Слева — личные сообщения, чаты точек, отделов и смен, канал объявлений." action={<Button variant="outline" size="sm" onClick={() => setNewOpen(true)}>Написать коллеге</Button>} />
          </div>
        ) : (
          <>
            <header className="flex h-14 shrink-0 items-center gap-2 border-b bg-card px-2 sm:px-3">
              <Button variant="ghost" size="icon-sm" className="md:hidden" onClick={() => setSelected(null)} aria-label="К списку чатов"><ChevronLeft /></Button>
              <ConvAvatar c={head} />
              <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setInfoOpen(true)}>
                <span className="block truncate text-sm font-semibold">{head.title}</span>
                <span className="block truncate text-xs text-muted-foreground">{subtitle}</span>
              </button>
              <Button variant="ghost" size="icon-sm" onClick={() => setInSearch((s) => ({ open: !s.open, q: "", hits: [] }))} aria-label="Поиск в чате" aria-pressed={inSearch.open}><Search /></Button>
              <Button variant="ghost" size="icon-sm" onClick={() => setInfoOpen(true)} aria-label="О чате"><Info /></Button>
            </header>
            {inSearch.open && (
              <div className="relative shrink-0 border-b bg-card px-3 py-2">
                <Input autoFocus value={inSearch.q} onChange={(e) => setInSearch((s) => ({ ...s, q: e.target.value }))} placeholder="Найти в этом чате" className="h-8" aria-label="Найти в этом чате" onKeyDown={(e) => e.key === "Escape" && setInSearch({ open: false, q: "", hits: [] })} />
                {inSearch.q.trim().length >= 2 && (
                  <ul className="absolute inset-x-3 top-full z-20 mt-1 max-h-72 overflow-y-auto rounded-lg border bg-popover py-1 shadow-md">
                    {inSearch.hits.length === 0 && <li className="px-3 py-3 text-xs text-muted-foreground">Совпадений нет</li>}
                    {inSearch.hits.map((h) => (
                      <li key={h.id}>
                        <button type="button" className="block w-full px-3 py-1.5 text-left text-xs hover:bg-muted" onClick={() => { void jump(h.id); setInSearch({ open: false, q: "", hits: [] }); }}>
                          <span className="text-muted-foreground">{listTime(h.at)} · {h.author}</span>
                          <span className="block truncate">{h.snippet}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            {details && details.pinned.length > 0 && (
              <button type="button" onClick={() => void jump(details.pinned[0].id)} className="flex shrink-0 items-center gap-2 border-b bg-olive-soft/50 px-3 py-1.5 text-left text-xs hover:bg-olive-soft">
                <Pin className="size-3.5 shrink-0 text-olive" />
                <span className="min-w-0 flex-1">
                  <span className="font-medium">Закреплено{details.pinned.length > 1 ? ` · ${details.pinned.length}` : ""}</span>{" "}
                  <span className="text-muted-foreground">{details.pinned[0].body.slice(0, 140)}</span>
                </span>
              </button>
            )}

            <div className="relative min-h-0 flex-1">
              <div
                ref={scroller}
                className="h-full overflow-y-auto px-2 py-3 sm:px-5"
                onScroll={(e) => {
                  const el = e.currentTarget;
                  const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
                  setAtBottom(bottom);
                  if (bottom) setPendingBelow(0);
                }}
              >
                {hasMore && <div className="mb-2 flex justify-center"><Button variant="ghost" size="sm" onClick={loadOlder}>Показать раньше</Button></div>}
                {!loading && messages.length === 0 && (
                  <EmptyState title="Сообщений пока нет" description={details?.can.post ? "Напишите первым." : undefined} />
                )}
                {messages.map((m, i) => {
                  const prev = messages[i - 1];
                  const newDay = !prev || dayKey(prev.createdAt) !== dayKey(m.createdAt);
                  const grouped = !!prev && !newDay && prev.author?.id === m.author?.id && new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() < 5 * 60_000;
                  return (
                    <Fragment key={m.id}>
                      {newDay && (
                        <div className="my-3 flex justify-center"><span className="rounded-full bg-muted px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">{dayLabel(m.createdAt)}</span></div>
                      )}
                      <MessageBubble
                        m={m}
                        showAuthor={!grouped}
                        highlight={highlight === m.id}
                        canPin={!!details?.can.pin}
                        onReply={() => { setEditing(null); setReplyTo(m); }}
                        onEdit={() => { setReplyTo(null); setEditing(m); }}
                        onDelete={() => void remove(m)}
                        onPin={() => void togglePin(m)}
                        onJump={(id) => void jump(id)}
                      />
                    </Fragment>
                  );
                })}
              </div>
              {(!atBottom || pendingBelow > 0) && messages.length > 0 && (
                <Button variant="outline" size="sm" className="absolute right-4 bottom-3 rounded-full shadow-md" onClick={() => scrollToBottom(true)}>
                  <ArrowDown /> {pendingBelow > 0 ? `Новые: ${pendingBelow}` : "Вниз"}
                </Button>
              )}
            </div>

            <Composer
              key={`${selected}:${editing?.id ?? ""}`}
              disabledReason={disabledReason}
              replyTo={replyTo}
              editing={editing}
              initialText={editing?.body ?? ""}
              onCancelReply={() => setReplyTo(null)}
              onCancelEdit={() => setEditing(null)}
              onSend={send}
            />
          </>
        )}
      </section>

      <NewChatDialog open={newOpen} onOpenChange={setNewOpen} contacts={contacts} moderator={moderator} onOpened={(id) => { void refreshList().then(() => selectConversation(id)); }} />
      {moderator && <ManageDialog open={manageOpen} onOpenChange={setManageOpen} onOpen={(id) => { void refreshList().then(() => selectConversation(id)); }} />}
      {details && <InfoSheet open={infoOpen} onOpenChange={setInfoOpen} conv={details} contacts={contacts} onChanged={() => { if (selected) void refreshDetails(selected); void refreshList(); }} />}
    </div>
  );
}
