import { OfflineQueue, type QueueStorage, type SendResult } from "@os/lib/pos/offline-queue";

export const QUEUE_PREFIX = "hos_pos_queue:";

export interface JournalLike extends QueueStorage {
  keys(): string[];
}

export function queueNames(j: JournalLike): string[] {
  return j.keys().filter((k) => k.startsWith(QUEUE_PREFIX)).map((k) => k.slice(QUEUE_PREFIX.length));
}

export function queueCounts(j: JournalLike) {
  let queued = 0, rejected = 0;
  for (const n of queueNames(j)) {
    for (const it of new OfflineQueue(j, n).list()) (it.rejected ? rejected++ : queued++);
  }
  return { queued, rejected };
}

/** Отправляет один чек: «sent», либо {rejected} (сервер отказал по данным), либо бросает исключение (нет связи / нет входа). */
export type Sender = (payload: unknown) => Promise<SendResult>;

/**
 * Отправка очереди из главного процесса. Чек уходит с тем же clientId, что и в очереди, а сервер принимает
 * чек идемпотентно по clientId — повторная отправка (в том числе одновременно со страницей кассы) дублей не создаёт.
 */
export async function flushJournal(j: JournalLike, send: Sender) {
  let sent = 0, failed = 0;
  for (const n of queueNames(j)) {
    const r = await new OfflineQueue(j, n).flush((item) => send(item.payload));
    sent += r.sent; failed += r.failed;
  }
  return { sent, failed, ...queueCounts(j) };
}

/** Преобразует ответ сервера в результат отправки. 5xx, 401/403/408/429 — «попробовать позже» (исключение). */
export function classifyResponse(status: number, message: string): SendResult {
  if (status >= 200 && status < 300) return "sent";
  if (status >= 500 || [401, 403, 408, 429].includes(status)) throw new Error(`HTTP ${status}`);
  return { rejected: message || `Ошибка ${status}` };
}

export function pluralChecks(n: number): string {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return "чек";
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return "чека";
  return "чеков";
}

export function statusText(s: { online: boolean; queued: number; rejected?: number }): string | null {
  const rej = s.rejected ? `, отказов сервера: ${s.rejected}` : "";
  if (!s.online) return `Офлайн, ${s.queued} ${pluralChecks(s.queued)} в очереди${rej}`;
  if (s.queued || s.rejected) return `Связь есть, отправляем: ${s.queued} ${pluralChecks(s.queued)} в очереди${rej}`;
  return null;
}
