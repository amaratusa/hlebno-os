/** Мост настольной программы «Хлебно Касса» (apps/desktop). В обычном браузере его нет. */
interface Window {
  hlebnoKassa?: {
    version: string;
    /** Очередь чеков в журнале на диске программы вместо localStorage страницы. */
    queueStorage: { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void };
  };
}
