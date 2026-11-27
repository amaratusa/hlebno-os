import type { RoleCode } from "@/lib/labels";
import type { ConversationKind } from "@/lib/messenger";

export interface ConvItem {
  id: string;
  kind: ConversationKind;
  title: string;
  autoKey: string | null;
  archived: boolean;
  muted: boolean;
  memberCount: number;
  peer: { id: string; name: string; role: RoleCode; isActive: boolean } | null;
  unread: number;
  lastMessage: { id: string; at: string; author: string | null; mine: boolean; text: string } | null;
  sortAt: string;
}

export interface ConvDetails {
  id: string;
  kind: ConversationKind;
  title: string;
  description: string | null;
  autoKey: string | null;
  archived: boolean;
  muted: boolean;
  myRole: "MEMBER" | "ADMIN";
  peer: ConvItem["peer"];
  members: { userId: string; name: string; role: RoleCode; isActive: boolean; memberRole: "MEMBER" | "ADMIN"; auto: boolean; lastReadAt: string | null }[];
  pinned: { id: string; body: string; author: string | null; at: string }[];
  can: { post: boolean; pin: boolean; moderate: boolean; manage: boolean };
}

export interface Msg {
  id: string;
  conversationId: string;
  author: { id: string; name: string; role: RoleCode } | null;
  mine: boolean;
  body: string;
  deleted: boolean;
  editedAt: string | null;
  pinned: boolean;
  createdAt: string;
  attachments: { id: string; fileName: string; mimeType: string; sizeBytes: number }[];
  replyTo: { id: string; author: string | null; body: string } | null;
  readBy: number;
  recipients: number;
  can: { edit: boolean; delete: boolean };
}

export interface Contact { id: string; name: string; role: RoleCode; position: string | null; outlet: string | null }
export interface SearchHit { id: string; conversationId: string; conversationTitle: string; author: string | null; at: string; snippet: string }

const TZ = "Europe/Moscow";
const dayFmt = new Intl.DateTimeFormat("ru-RU", { timeZone: TZ, day: "numeric", month: "long" });
const dayKeyFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ });
const timeFmt = new Intl.DateTimeFormat("ru-RU", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
const shortFmt = new Intl.DateTimeFormat("ru-RU", { timeZone: TZ, day: "2-digit", month: "2-digit" });

export const dayKey = (iso: string) => dayKeyFmt.format(new Date(iso));
export const timeOf = (iso: string) => timeFmt.format(new Date(iso));

export function dayLabel(iso: string) {
  const k = dayKey(iso);
  const today = dayKeyFmt.format(new Date());
  const y = dayKeyFmt.format(new Date(Date.now() - 86_400_000));
  if (k === today) return "Сегодня";
  if (k === y) return "Вчера";
  return dayFmt.format(new Date(iso));
}

/** Время в списке чатов: сегодня — часы, раньше — дата. */
export function listTime(iso: string) {
  return dayKey(iso) === dayKeyFmt.format(new Date()) ? timeOf(iso) : shortFmt.format(new Date(iso));
}

export function fileSize(n: number) {
  if (n < 1024) return `${n} Б`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} КБ`;
  return `${(n / 1024 / 1024).toFixed(1).replace(".", ",")} МБ`;
}

export function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("") || "?";
}

export const CHAT_EVENT = "hos:chat";
