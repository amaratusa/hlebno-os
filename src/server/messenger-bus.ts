import { EventEmitter } from "node:events";

/**
 * Шина событий мессенджера в памяти процесса: доставка через SSE без внешних сервисов.
 * Приложение работает одним процессом (next start); при нескольких экземплярах
 * клиенты всё равно получают данные опросом раз в 20 секунд.
 */
export interface ChatEvent { type: "message" | "read" | "conversation"; conversationId: string; messageId?: string }

const g = globalThis as unknown as { __hosChatBus?: EventEmitter };
const bus = g.__hosChatBus ?? (g.__hosChatBus = new EventEmitter().setMaxListeners(0));

export function publish(userIds: string[], event: ChatEvent) {
  for (const id of new Set(userIds)) bus.emit(`u:${id}`, event);
}

export function subscribe(userId: string, fn: (e: ChatEvent) => void) {
  bus.on(`u:${userId}`, fn);
  return () => bus.off(`u:${userId}`, fn);
}
