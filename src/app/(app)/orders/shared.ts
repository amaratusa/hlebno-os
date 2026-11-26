import type { Tone } from "@/components/kit/page";
export const ORDER_TONE: Record<string, Tone> = { NEW: "warning", CONFIRMED: "info", IN_PRODUCTION: "info", READY: "olive", DELIVERING: "info", DONE: "olive", CANCELLED: "danger" };
/** Допустимые переходы (зеркало серверного ORDER_FLOW). */
export const NEXT: Record<string, { to: string; label: string }[]> = {
  NEW: [{ to: "CONFIRMED", label: "Подтвердить" }],
  CONFIRMED: [{ to: "IN_PRODUCTION", label: "В производство" }, { to: "READY", label: "Готов" }],
  IN_PRODUCTION: [{ to: "READY", label: "Готов" }],
  READY: [{ to: "DELIVERING", label: "Передан в доставку" }, { to: "DONE", label: "Выдан / выполнен" }],
  DELIVERING: [{ to: "DONE", label: "Доставлен" }],
  DONE: [],
  CANCELLED: [],
};
