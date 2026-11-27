/**
 * Мессенджер сотрудников: правила доступа, автоматические чаты и подсчёт непрочитанного.
 * Чистые функции без обращения к базе — используются сервисом, интерфейсом и тестами.
 */
import type { RoleCode } from "./labels";

export type ConversationKind = "DIRECT" | "GROUP" | "CHANNEL";
export type MemberRole = "MEMBER" | "ADMIN";

export const ANNOUNCEMENTS_KEY = "announcements";
export const MAX_BODY = 4000;
export const MAX_FILES = 5;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const EDIT_WINDOW_MS = 24 * 3600 * 1000;
export const ATTACHMENT_MIME = ["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf"] as const;

/** Роли, которые пишут в канал объявлений (и в любые каналы). */
export const CHANNEL_POSTER_ROLES: RoleCode[] = ["OWNER", "CEO", "ADMIN", "OUTLET_MANAGER"];
/** Руководство: состоит во всех чатах точек и отделов. */
export const LEADER_ROLES: RoleCode[] = ["OWNER", "CEO", "ADMIN"];

export const DEPARTMENTS: Record<string, { title: string; roles: RoleCode[] }> = {
  management: { title: "Руководство", roles: ["OWNER", "CEO", "ADMIN", "FINANCE_MANAGER", "OUTLET_MANAGER"] },
  production: { title: "Производство", roles: ["TECHNOLOGIST", "BAKER"] },
  warehouse: { title: "Склад и закупки", roles: ["STOREKEEPER"] },
  sales: { title: "Продажи", roles: ["SELLER", "OUTLET_MANAGER"] },
  delivery: { title: "Доставка", roles: ["COURIER"] },
  finance: { title: "Финансы", roles: ["FINANCE_MANAGER", "ACCOUNTANT"] },
};

export interface RuleUser { id: string; role: RoleCode; moderator: boolean }
export interface RuleConversation { kind: ConversationKind; archivedAt: Date | string | null; autoKey?: string | null }
export interface RuleMember { role: MemberRole }

/** Писать в чат: архив только для чтения; в канал — руководство, управляющие и админы канала; в личке — пока собеседник работает. */
export function canPost(conv: RuleConversation, member: RuleMember | null, user: RuleUser, opts: { peerActive?: boolean } = {}): boolean {
  if (!member || conv.archivedAt) return false;
  if (conv.kind === "DIRECT") return opts.peerActive !== false;
  if (conv.kind === "CHANNEL") return member.role === "ADMIN" || CHANNEL_POSTER_ROLES.includes(user.role) || user.moderator;
  return true;
}

/** Закрепить сообщение: в личке — оба участника, в группах и каналах — модераторы, админы чата и управляющие. */
export function canPin(conv: RuleConversation, member: RuleMember | null, user: RuleUser): boolean {
  if (!member || conv.archivedAt) return false;
  if (conv.kind === "DIRECT") return true;
  return user.moderator || member.role === "ADMIN" || CHANNEL_POSTER_ROLES.includes(user.role);
}

export interface RuleMessage { authorId: string | null; createdAt: Date | string; deletedAt: Date | string | null }

/** Редактировать можно только своё неудалённое сообщение в течение суток. */
export function canEditMessage(msg: RuleMessage, userId: string, now = Date.now()): boolean {
  if (msg.deletedAt || msg.authorId !== userId) return false;
  return now - new Date(msg.createdAt).getTime() <= EDIT_WINDOW_MS;
}

/** Удалить: автор или модератор. Удаление мягкое — в ленте остаётся «Сообщение удалено». */
export function canDeleteMessage(msg: RuleMessage, userId: string, moderator: boolean): boolean {
  if (msg.deletedAt) return false;
  return msg.authorId === userId || moderator;
}

/** Непрочитанные: чужие неудалённые сообщения позже отметки прочтения. */
export function countUnread(messages: RuleMessage[], lastReadAt: Date | string | null, userId: string): number {
  const since = lastReadAt ? new Date(lastReadAt).getTime() : -Infinity;
  return messages.filter((m) => !m.deletedAt && m.authorId !== userId && new Date(m.createdAt).getTime() > since).length;
}

/** Сколько участников (кроме автора) прочитали сообщение. */
export function readByCount(msg: { authorId: string | null; createdAt: Date | string }, members: { userId: string; lastReadAt: Date | string | null }[]): number {
  const t = new Date(msg.createdAt).getTime();
  return members.filter((m) => m.userId !== msg.authorId && m.lastReadAt && new Date(m.lastReadAt).getTime() >= t).length;
}

export function directKey(a: string, b: string): string {
  return [a, b].sort().join(":");
}

// ── Автоматические чаты ──

export interface SyncUser {
  id: string;
  role: RoleCode;
  isActive: boolean;
  canChat: boolean;
  employee: { outletId: string | null; status: "ACTIVE" | "FIRED" } | null;
}
export interface SyncOutlet { id: string; name: string; status: string }
export interface SyncShift { userId: string; outletId: string | null; date: string }
export interface DesiredChat { autoKey: string; kind: ConversationKind; title: string; description: string; outletId: string | null; userIds: string[]; admins: string[] }

function ddmm(date: string) {
  return `${date.slice(8, 10)}.${date.slice(5, 7)}`;
}

/**
 * Какие автоматические чаты должны существовать и кто в них состоит.
 * Канал объявлений — все работающие; чат точки — сотрудники точки и руководство;
 * чат отдела — роли отдела и руководство (создаётся, когда в отделе есть кто-то кроме руководства);
 * чат смены — кто сегодня работает на точке, плюс её управляющий.
 */
export function desiredAutoChats(users: SyncUser[], outlets: SyncOutlet[], shifts: SyncShift[], today: string): DesiredChat[] {
  const active = users.filter((u) => u.isActive && u.canChat && u.employee?.status !== "FIRED");
  const leaders = active.filter((u) => LEADER_ROLES.includes(u.role)).map((u) => u.id);
  const posters = active.filter((u) => CHANNEL_POSTER_ROLES.includes(u.role)).map((u) => u.id);
  const out: DesiredChat[] = [
    { autoKey: ANNOUNCEMENTS_KEY, kind: "CHANNEL", title: "Объявления", description: "Новости и распоряжения для всей команды. Пишут руководство и управляющие.", outletId: null, userIds: active.map((u) => u.id), admins: posters },
  ];
  for (const o of outlets) {
    if (o.status === "CLOSED") continue;
    const staff = active.filter((u) => u.employee?.outletId === o.id).map((u) => u.id);
    const managers = active.filter((u) => u.role === "OUTLET_MANAGER" && u.employee?.outletId === o.id).map((u) => u.id);
    out.push({ autoKey: `outlet:${o.id}`, kind: "GROUP", title: o.name, description: "Чат точки: все сотрудники точки и руководство.", outletId: o.id, userIds: uniq([...leaders, ...staff]), admins: managers });
  }
  for (const [code, d] of Object.entries(DEPARTMENTS)) {
    const own = active.filter((u) => d.roles.includes(u.role) && !LEADER_ROLES.includes(u.role)).map((u) => u.id);
    if (!own.length) continue;
    out.push({ autoKey: `dept:${code}`, kind: "GROUP", title: d.title, description: `Чат отдела «${d.title}».`, outletId: null, userIds: uniq([...leaders, ...own]), admins: [] });
  }
  const byOutlet = new Map<string, Set<string>>();
  for (const s of shifts) {
    if (s.date !== today || !s.outletId) continue;
    if (!active.some((u) => u.id === s.userId)) continue;
    if (!byOutlet.has(s.outletId)) byOutlet.set(s.outletId, new Set());
    byOutlet.get(s.outletId)!.add(s.userId);
  }
  for (const [outletId, ids] of byOutlet) {
    const o = outlets.find((x) => x.id === outletId);
    if (!o) continue;
    const managers = active.filter((u) => u.role === "OUTLET_MANAGER" && u.employee?.outletId === outletId).map((u) => u.id);
    out.push({ autoKey: `shift:${outletId}:${today}`, kind: "GROUP", title: `Смена ${ddmm(today)} · ${o.name}`, description: "Чат сегодняшней смены по графику. Завтра станет архивом.", outletId, userIds: uniq([...ids, ...managers]), admins: managers });
  }
  return out;
}

function uniq<T>(a: T[]): T[] {
  return [...new Set(a)];
}

/** Разница участников: кого добавить и кого снять (снимаются только выданные синхронизацией). */
export function membershipDiff(current: { userId: string; auto: boolean }[], desired: string[]) {
  const want = new Set(desired);
  const have = new Set(current.map((m) => m.userId));
  return {
    add: desired.filter((id) => !have.has(id)),
    remove: current.filter((m) => m.auto && !want.has(m.userId)).map((m) => m.userId),
  };
}

/** Проверка сигнатуры файла: тип из браузера не принимается на веру. */
export function sniffMime(head: Uint8Array): (typeof ATTACHMENT_MIME)[number] | null {
  const b = (i: number) => head[i];
  if (b(0) === 0x25 && b(1) === 0x50 && b(2) === 0x44 && b(3) === 0x46) return "application/pdf";
  if (b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4e && b(3) === 0x47) return "image/png";
  if (b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) return "image/jpeg";
  if (b(0) === 0x47 && b(1) === 0x49 && b(2) === 0x46 && b(3) === 0x38) return "image/gif";
  if (b(0) === 0x52 && b(1) === 0x49 && b(2) === 0x46 && b(3) === 0x46 && b(8) === 0x57 && b(9) === 0x45 && b(10) === 0x42 && b(11) === 0x50) return "image/webp";
  return null;
}
