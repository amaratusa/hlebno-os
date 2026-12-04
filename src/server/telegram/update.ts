import { z } from "zod";

const id = z.number().int().safe().positive();
const schema = z.object({
  update_id: z.number().int().safe().nonnegative(),
  message: z.object({
    date: z.number().int().safe(),
    text: z.string().max(128),
    chat: z.object({ id, type: z.literal("private") }),
    from: z.object({ id, is_bot: z.literal(false) }),
    forward_origin: z.never().optional(),
  }),
});

export function privateCommand(input: unknown, username: string, now = Date.now()) {
  const parsed = schema.safeParse(input);
  if (!parsed.success) return null;
  const { update_id, message } = parsed.data;
  if (message.chat.id !== message.from.id || Math.abs(now - message.date * 1000) > 5 * 60_000) return null;
  const match = /^\/(start|help|link|status|pending|done|unlink)(?:@([A-Za-z0-9_]+))?$/.exec(message.text.trim());
  if (!match || (match[2] && match[2].toLowerCase() !== username.toLowerCase())) return null;
  return { id: update_id, chatId: String(message.chat.id), command: match[1] };
}
