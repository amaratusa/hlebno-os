import type { Tone } from "./page";

export const PAYMENT_TONE: Record<string, Tone> = { UNPAID: "neutral", PARTIAL: "warning", PAID: "olive", CANCELLED: "neutral" };
export const TX_STATUS_TONE: Record<string, Tone> = { PENDING_APPROVAL: "warning", PLANNED: "info", COMPLETED: "olive", CANCELLED: "neutral" };
export const TASK_TONE: Record<string, Tone> = { TODO: "neutral", IN_PROGRESS: "info", BLOCKED: "danger", DONE: "olive" };
export const PROJECT_TONE: Record<string, Tone> = { DRAFT: "neutral", ACTIVE: "olive", ON_HOLD: "warning", COMPLETED: "dark", CANCELLED: "neutral" };
export const OP_TONE: Record<string, Tone> = { PLANNED: "info", COMPLETED: "olive", CANCELLED: "neutral", ACTIVE: "olive", REPAID: "dark" };
