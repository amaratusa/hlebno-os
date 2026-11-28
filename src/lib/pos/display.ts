import { z } from "zod";
import { displayHintSchema } from "./display-content";

const kop = z.number().int().min(0).max(1_000_000_000_00);

export const displayLineSchema = z.object({
  name: z.string().trim().min(1).max(200),
  qty: z.string().trim().min(1).max(40),
  amountKop: kop,
});

/**
 * Электронная оплата на экране покупателя: ожидание (СБП — QR на сумму, карта — «приложите карту»), успех, отказ или время вышло.
 * QR передаётся строкой платёжной ссылки, картинку рисует сам экран.
 */
export const displayPaySchema = z.object({
  channel: z.enum(["CARD", "SBP"]),
  state: z.enum(["waiting", "approved", "failed", "timeout", "cancelled"]),
  amountKop: kop,
  qr: z.string().max(1000).nullable(),
  emulated: z.boolean(),
  expiresAt: z.string().max(40).nullable(),
  message: z.string().max(200).nullable(),
});
export type DisplayPay = z.infer<typeof displayPaySchema>;

/** Состояние, которое касса показывает покупателю. */
export const displayMsgSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("idle"), outlet: z.string().max(120).nullable() }),
  z.object({
    type: z.literal("cart"),
    lines: z.array(displayLineSchema).max(200),
    subtotalKop: kop,
    discountKop: kop,
    totalKop: kop,
    /** Подсказка «к чеку» для покупателя (показывается, если включена в настройках экрана). */
    hint: displayHintSchema.nullish(),
  }),
  z.object({
    type: z.literal("paying"),
    lines: z.array(displayLineSchema).max(200),
    totalKop: kop,
    method: z.enum(["cash", "card", "sbp", "mixed"]).nullish(),
    /** Идёт оплата картой на терминале или по СБП: покупателю — QR или подсказка у терминала. */
    pay: displayPaySchema.nullish(),
  }),
  z.object({
    type: z.literal("paid"),
    totalKop: kop,
    changeKop: kop,
    qr: z.string().max(500).nullable(),
    emulated: z.boolean(),
    /** Чек, который покупатель может оценить на экране. Нет у офлайн-продаж. */
    receiptId: z.string().max(40).nullish(),
  }),
]);

export type DisplayMsg = z.infer<typeof displayMsgSchema>;

export const DISPLAY_CHANNEL = "hos-pos-display";
export const TERMINAL_KEY = "hos_pos_terminal";
export const DISPLAY_STATE_KEY = "hos_pos_display_state";
/** Ссылка и короткий код действуют 36 часов и продлеваются, пока касса пишет состояние. */
export const PAIR_TTL_MS = 36 * 3600_000;
export const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function parseDisplayMsg(raw: unknown): DisplayMsg | null {
  const r = displayMsgSchema.safeParse(raw);
  return r.success ? r.data : null;
}

export function idleMsg(outlet: string | null): DisplayMsg {
  return { type: "idle", outlet };
}

export function normalizePairCode(code: string) {
  return code.replace(/[\s-]/g, "").toUpperCase();
}
