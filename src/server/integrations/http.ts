import { db } from "../db";

/** HTTP-запрос к внешнему API: таймаут, повтор при сетевых сбоях и 5xx/429 (до 3 попыток). */
export async function request(url: string, init: RequestInit & { timeoutMs?: number; retryOn429?: boolean } = {}, attempts = 3): Promise<Response> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), init.timeoutMs ?? 15_000);
    try {
      const res = await fetch(url, { ...init, signal: ac.signal });
      if ((res.status >= 500 || (res.status === 429 && init.retryOn429 !== false)) && i < attempts - 1) {
        await new Promise((r) => setTimeout(r, 500 * 2 ** i));
        continue;
      }
      return res;
    } catch (e) {
      last = e;
      if (i < attempts - 1) await new Promise((r) => setTimeout(r, 500 * 2 ** i));
    } finally {
      clearTimeout(t);
    }
  }
  throw new Error(`Нет связи с ${new URL(url).host}: ${last instanceof Error ? last.message : String(last)}`);
}

export async function json<T>(res: Response): Promise<T> {
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`Некорректный ответ: ${text.slice(0, 200)}`);
  }
}

/** Журнал синхронизации; dedupeKey защищает от повторной обработки одного события. */
export async function logSync(integration: string, action: string, status: "OK" | "ERROR" | "SKIPPED", message: string, details?: unknown, dedupeKey?: string) {
  try {
    await db.integrationLog.create({ data: { integration, action, status, message: message.slice(0, 1000), details: details === undefined ? undefined : (JSON.parse(JSON.stringify(details)) as never), dedupeKey } });
  } catch (e) {
    if ((e as { code?: string }).code !== "P2002") throw e;
  }
}

export async function setState(key: string, data: { lastStatus?: string; lastError?: string | null; lastCheckAt?: Date; lastSyncAt?: Date; settings?: unknown; enabled?: boolean }) {
  const { settings, ...rest } = data;
  const s = settings === undefined ? {} : { settings: JSON.parse(JSON.stringify(settings)) as never };
  await db.integrationState.upsert({ where: { key }, create: { key, ...rest, ...s }, update: { ...rest, ...s } });
}
