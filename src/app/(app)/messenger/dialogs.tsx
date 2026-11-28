"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Archive, ArchiveRestore, BellOff, Bell, LogIn, Megaphone, RefreshCw, Search, Shield, UserMinus, UserPlus, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Pill } from "@/components/kit/page";
import { useConfirm } from "@/components/kit/confirm";
import { api } from "@/lib/api-client";
import { ROLE_LABELS } from "@/lib/labels";
import { cn } from "@/lib/utils";
import { initials, type Contact, type ConvDetails } from "./types";

const err = (e: unknown) => toast.error(e instanceof Error ? e.message : "Ошибка");

function ContactPicker({ contacts, selected, onToggle, single, onPick }: { contacts: Contact[]; selected?: Set<string>; onToggle?: (id: string) => void; single?: boolean; onPick?: (id: string) => void }) {
  const [q, setQ] = useState("");
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? contacts.filter((c) => [c.name, c.position ?? "", c.outlet ?? "", ROLE_LABELS[c.role]].join(" ").toLowerCase().includes(t)) : contacts;
  }, [contacts, q]);
  return (
    <div className="flex min-h-0 min-w-0 flex-col gap-2">
      <div className="relative min-w-0">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Имя, должность или точка" className="pl-8" aria-label="Поиск сотрудника" />
      </div>
      <ul className="min-w-0 overflow-x-hidden rounded-lg border">
        {list.length === 0 && <li className="px-3 py-6 text-center text-xs text-muted-foreground">{contacts.length ? "Никого не нашли" : "Пока нет других сотрудников с доступом к системе"}</li>}
        {list.map((c) => (
          <li key={c.id} className="min-w-0 border-b last:border-b-0">
            <label className={cn("flex min-w-0 cursor-pointer items-center gap-3 px-3 py-2 hover:bg-muted")} onClick={single ? () => onPick?.(c.id) : undefined}>
              {!single && <Checkbox checked={selected?.has(c.id)} onCheckedChange={() => onToggle?.(c.id)} aria-label={c.name} />}
              <span className="grid size-8 shrink-0 place-items-center rounded-full bg-accent text-[11px] font-semibold text-accent-foreground">{initials(c.name)}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{c.name}</span>
                <span className="block truncate text-xs text-muted-foreground">{[c.position ?? ROLE_LABELS[c.role], c.outlet].filter(Boolean).join(" · ")}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function NewChatDialog({ open, onOpenChange, contacts, moderator, onOpened }: { open: boolean; onOpenChange: (o: boolean) => void; contacts: Contact[]; moderator: boolean; onOpened: (id: string) => void }) {
  const [mode, setMode] = useState<"direct" | "GROUP" | "CHANNEL">("direct");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  async function openDirect(userId: string) {
    try {
      const r = await api<{ id: string }>("POST", "/messenger/direct", { userId });
      onOpenChange(false);
      onOpened(r.id);
    } catch (e) { err(e); }
  }
  async function createGroup() {
    setBusy(true);
    try {
      const r = await api<{ id: string }>("POST", "/messenger/groups", { kind: mode, title, description: description || null, memberIds: [...selected] });
      toast.success(mode === "CHANNEL" ? "Канал создан" : "Группа создана");
      onOpenChange(false);
      setTitle(""); setDescription(""); setSelected(new Set()); setMode("direct");
      onOpened(r.id);
    } catch (e) { err(e); } finally { setBusy(false); }
  }
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-md">
        <div className="shrink-0 space-y-3 px-4 pt-4 pr-12 pb-3">
          <DialogHeader>
            <DialogTitle>{mode === "direct" ? "Новое сообщение" : mode === "GROUP" ? "Новая группа" : "Новый канал"}</DialogTitle>
            <DialogDescription>{mode === "direct" ? "Личный чат с коллегой. Его видите только вы двое." : mode === "GROUP" ? "Писать могут все участники." : "Пишут руководство, управляющие и админы канала, остальные читают."}</DialogDescription>
          </DialogHeader>
          {moderator && (
            <div className="grid min-w-0 grid-cols-3 gap-1 rounded-lg bg-muted p-1 text-xs" role="tablist">
              {([["direct", "Личное"], ["GROUP", "Группа"], ["CHANNEL", "Канал"]] as const).map(([k, l]) => (
                <button key={k} type="button" role="tab" aria-selected={mode === k} onClick={() => setMode(k)} className={cn("min-w-0 truncate rounded-md py-1.5 font-medium text-muted-foreground", mode === k && "bg-background text-foreground shadow-xs")}>{l}</button>
              ))}
            </div>
          )}
        </div>
        <DialogBody className="px-4 py-3">
          {mode === "direct" ? (
            <ContactPicker contacts={contacts} single onPick={openDirect} />
          ) : (
            <div className="flex min-w-0 flex-col gap-3">
              <div className="grid min-w-0 gap-1.5"><Label htmlFor="gt">Название</Label><Input id="gt" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} placeholder={mode === "CHANNEL" ? "Например, «Новости производства»" : "Например, «Закупка к Новому году»"} /></div>
              <div className="grid min-w-0 gap-1.5"><Label htmlFor="gd">Описание</Label><Textarea id="gd" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} className="min-h-14" /></div>
              <div className="text-xs text-muted-foreground">Участники: выбрано {selected.size}</div>
              <ContactPicker contacts={contacts} selected={selected} onToggle={toggle} />
            </div>
          )}
        </DialogBody>
        {mode !== "direct" && (
          <DialogFooter className="mx-0 mb-0"><Button onClick={createGroup} disabled={busy || !title.trim()}>Создать</Button></DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function InfoSheet({ open, onOpenChange, conv, contacts, onChanged }: { open: boolean; onOpenChange: (o: boolean) => void; conv: ConvDetails; contacts: Contact[]; onChanged: () => void }) {
  const confirm = useConfirm();
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const memberIds = new Set(conv.members.map((m) => m.userId));
  const candidates = contacts.filter((c) => !memberIds.has(c.id));

  async function call(fn: () => Promise<unknown>, okText?: string) {
    try { await fn(); if (okText) toast.success(okText); onChanged(); } catch (e) { err(e); }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full min-w-0 gap-0 overflow-x-hidden overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch] sm:max-w-sm">
        <SheetHeader className="sticky top-0 z-10 border-b bg-popover">
          <SheetTitle>{conv.title}</SheetTitle>
          <SheetDescription>
            {conv.kind === "DIRECT" ? (conv.peer ? `${ROLE_LABELS[conv.peer.role]}${conv.peer.isActive ? "" : " · не работает"}` : "") : conv.description ?? (conv.kind === "CHANNEL" ? "Канал" : "Группа")}
          </SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-4 p-4">
          <label className="flex items-center justify-between gap-3 text-sm">
            <span className="flex items-center gap-2">{conv.muted ? <BellOff className="size-4" /> : <Bell className="size-4" />} Без звука</span>
            <Switch checked={conv.muted} onCheckedChange={(v) => call(() => api("POST", `/messenger/conversations/${conv.id}/mute`, { muted: v }))} aria-label="Без звука" />
          </label>
          <p className="-mt-2 text-xs text-muted-foreground">Чат без звука не попадает в счётчик непрочитанных в меню.</p>

          {conv.kind !== "DIRECT" && (
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-sm font-semibold">Участники · {conv.members.length}</h3>
                {conv.can.manage && !conv.archived && <Button variant="outline" size="sm" onClick={() => setAdding((a) => !a)}><UserPlus /> Добавить</Button>}
              </div>
              {adding && (
                <div className="mb-3 flex flex-col gap-2">
                  <ContactPickerInline contacts={candidates} selected={selected} onToggle={(id) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; })} />
                  <Button size="sm" disabled={!selected.size} onClick={() => call(async () => { await api("POST", `/messenger/groups/${conv.id}/members`, { userIds: [...selected] }); setSelected(new Set()); setAdding(false); }, "Участники добавлены")}>Добавить выбранных: {selected.size}</Button>
                </div>
              )}
              <ul className="divide-y rounded-lg border">
                {conv.members.map((m) => (
                  <li key={m.userId} className="flex items-center gap-2.5 px-3 py-2">
                    <span className={cn("grid size-7 shrink-0 place-items-center rounded-full bg-accent text-[10px] font-semibold text-accent-foreground", !m.isActive && "opacity-50")}>{initials(m.name)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium">{m.name}</span>
                      <span className="block truncate text-[11px] text-muted-foreground">{ROLE_LABELS[m.role]}{m.isActive ? "" : " · не работает"}{m.auto ? " · по роли" : ""}</span>
                    </span>
                    {m.memberRole === "ADMIN" && <Pill tone="olive"><Shield className="size-3" /> админ</Pill>}
                    {conv.can.manage && !m.auto && (
                      <Button variant="ghost" size="icon-xs" aria-label={`Убрать ${m.name}`} onClick={async () => { if (await confirm({ title: `Убрать ${m.name} из чата?`, confirmLabel: "Убрать", destructive: true })) await call(() => api("DELETE", `/messenger/groups/${conv.id}/members/${m.userId}`), "Участник убран"); }}>
                        <UserMinus />
                      </Button>
                    )}
                    {conv.can.manage && (
                      <Button variant="ghost" size="icon-xs" aria-label={m.memberRole === "ADMIN" ? `Снять права админа: ${m.name}` : `Сделать админом: ${m.name}`} title={m.memberRole === "ADMIN" ? "Снять админа" : "Сделать админом"} onClick={() => call(() => api("PATCH", `/messenger/groups/${conv.id}/members/${m.userId}`, { role: m.memberRole === "ADMIN" ? "MEMBER" : "ADMIN" }))}>
                        <Shield className={m.memberRole === "ADMIN" ? "text-olive" : ""} />
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
              {conv.autoKey && <p className="mt-2 text-xs text-muted-foreground">Состав автоматического чата обновляется по ролям, точкам в карточках сотрудников и графику смен.</p>}
            </div>
          )}

          {conv.can.manage && (
            <Button variant="outline" onClick={async () => {
              if (!conv.archived && !(await confirm({ title: "Отправить чат в архив?", description: "Сообщения останутся, писать будет нельзя.", confirmLabel: "В архив" }))) return;
              await call(() => api("PATCH", `/messenger/groups/${conv.id}`, { archived: !conv.archived }), conv.archived ? "Чат возвращён из архива" : "Чат в архиве");
            }}>
              {conv.archived ? <><ArchiveRestore /> Вернуть из архива</> : <><Archive /> В архив</>}
            </Button>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function ContactPickerInline(props: { contacts: Contact[]; selected: Set<string>; onToggle: (id: string) => void }) {
  return <ContactPicker {...props} />;
}

interface AdminRow { id: string; kind: "GROUP" | "CHANNEL"; title: string; auto: boolean; archived: boolean; members: number; messages: number; joined: boolean }

export function ManageDialog({ open, onOpenChange, onOpen }: { open: boolean; onOpenChange: (o: boolean) => void; onOpen: (id: string) => void }) {
  const [rows, setRows] = useState<AdminRow[] | null>(null);
  async function load() {
    try { setRows(await api<AdminRow[]>("GET", "/messenger/admin/conversations")); } catch (e) { err(e); }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (o) void load(); }}>
      <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-lg">
        <div className="shrink-0 space-y-3 px-4 pt-4 pr-12 pb-3">
          <DialogHeader>
            <DialogTitle>Группы и каналы</DialogTitle>
            <DialogDescription>Все чаты компании, кроме личных: личную переписку видят только её участники.</DialogDescription>
          </DialogHeader>
          <div className="flex justify-end">
            <Button variant="outline" size="sm" onClick={async () => { try { const r = await api<{ chats: number }>("POST", "/messenger/admin/sync"); toast.success(`Автоматические чаты обновлены: ${r.chats}`); await load(); } catch (e) { err(e); } }}>
              <RefreshCw /> Обновить состав по ролям и графику
            </Button>
          </div>
        </div>
        <DialogBody className="px-4 pb-4">
        <ul className="min-w-0 divide-y overflow-x-hidden rounded-lg border">
          {rows === null && <li className="px-3 py-6 text-center text-xs text-muted-foreground">Загрузка…</li>}
          {rows?.map((r) => (
            <li key={r.id} className="flex min-w-0 items-center gap-2.5 px-3 py-2">
              {r.kind === "CHANNEL" ? <Megaphone className="size-4 shrink-0 text-olive" /> : <Users className="size-4 shrink-0 text-olive" />}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium">{r.title}</span>
                <span className="block truncate text-[11px] text-muted-foreground">{r.members} участн. · {r.messages} сообщ.{r.auto ? " · автоматический" : ""}</span>
              </span>
              {r.archived && <Pill>архив</Pill>}
              {r.joined ? (
                <Button variant="ghost" size="sm" onClick={() => { onOpenChange(false); onOpen(r.id); }}>Открыть</Button>
              ) : (
                <Button variant="outline" size="sm" onClick={async () => { try { await api("POST", `/messenger/groups/${r.id}/join`); onOpenChange(false); onOpen(r.id); } catch (e) { err(e); } }}><LogIn /> Вступить</Button>
              )}
            </li>
          ))}
        </ul>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
