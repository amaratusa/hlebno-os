/**
 * Офлайн-очередь кассы: чеки, которые не удалось отправить на сервер, хранятся в localStorage
 * и отправляются повторно, когда связь вернётся. Сервер принимает чек идемпотентно по clientId,
 * поэтому повторная отправка не создаёт дублей.
 */

export interface QueueStorage {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

export interface QueueItem<P = unknown> {
  clientId: string;
  payload: P;
  createdAt: string;
  attempts: number;
  lastError?: string | null;
  /** Сервер отказал (ошибка в данных) — нужен разбор кассиром. */
  rejected?: boolean;
  /** Подпись для списка: сумма, время. */
  label?: string;
}

export type SendResult = "sent" | { rejected: string };

export class OfflineQueue<P = unknown> {
  private key: string;
  private busy = false;
  constructor(private storage: QueueStorage, name = "default") {
    this.key = `hos_pos_queue:${name}`;
  }

  list(): QueueItem<P>[] {
    try {
      const raw = this.storage.getItem(this.key);
      const v = raw ? (JSON.parse(raw) as QueueItem<P>[]) : [];
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  }

  private save(items: QueueItem<P>[]) {
    if (items.length) this.storage.setItem(this.key, JSON.stringify(items));
    else this.storage.removeItem(this.key);
  }

  add(item: { clientId: string; payload: P; label?: string }) {
    const items = this.list();
    if (items.some((x) => x.clientId === item.clientId)) return;
    items.push({ ...item, createdAt: new Date().toISOString(), attempts: 0 });
    this.save(items);
  }

  update(clientId: string, patch: Partial<QueueItem<P>>) {
    this.save(this.list().map((x) => (x.clientId === clientId ? { ...x, ...patch } : x)));
  }

  remove(clientId: string) {
    this.save(this.list().filter((x) => x.clientId !== clientId));
  }

  /** Сбросить отметку отказа, чтобы отправить чек ещё раз. */
  retry(clientId: string) {
    this.update(clientId, { rejected: false, lastError: null });
  }

  /** Отправить всё, что не помечено отказом. Сетевая ошибка (исключение) прекращает проход — связи нет. */
  async flush(send: (item: QueueItem<P>) => Promise<SendResult>): Promise<{ sent: number; failed: number; left: number }> {
    if (this.busy) return { sent: 0, failed: 0, left: this.list().length };
    this.busy = true;
    let sent = 0, failed = 0;
    try {
      for (const item of this.list()) {
        if (item.rejected) continue;
        try {
          const r = await send(item);
          if (r === "sent") {
            this.remove(item.clientId);
            sent++;
          } else {
            this.update(item.clientId, { rejected: true, lastError: r.rejected, attempts: item.attempts + 1 });
            failed++;
          }
        } catch (e) {
          this.update(item.clientId, { attempts: item.attempts + 1, lastError: e instanceof Error ? e.message : String(e) });
          break;
        }
      }
    } finally {
      this.busy = false;
    }
    return { sent, failed, left: this.list().length };
  }
}
