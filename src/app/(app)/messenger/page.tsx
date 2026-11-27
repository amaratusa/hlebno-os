import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { listContacts, listConversations } from "@/server/services/messenger";
import { ANNOUNCEMENTS_KEY } from "@/lib/messenger";
import { MessengerView } from "./messenger-view";

export const metadata: Metadata = { title: "Мессенджер" };

export default async function MessengerPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requirePagePerm("messenger.use");
  const sp = await searchParams;
  const [conversations, contacts] = await Promise.all([listConversations(ctx), listContacts(ctx)]);
  const c = typeof sp.c === "string" ? sp.c : null;
  const initialId = c === ANNOUNCEMENTS_KEY ? conversations.find((x) => x.autoKey === ANNOUNCEMENTS_KEY)?.id ?? null : conversations.some((x) => x.id === c) ? c : null;
  return (
    <MessengerView
      me={{ id: ctx.user.id, name: ctx.user.name }}
      moderator={can(ctx, "messenger.moderate")}
      initialConversations={conversations}
      contacts={contacts}
      initialId={initialId}
      initialMessageId={typeof sp.m === "string" ? sp.m : null}
    />
  );
}
