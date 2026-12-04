/**
 * Интерфейсы периферии кассы. В версии 0.1 есть только эмуляторы; настоящие драйверы подключаются
 * по этим же интерфейсам, экран кассы не меняется.
 */
import type { FiscalResult, FiscalTask } from "@os/lib/pos/fiscal";

export interface DeviceInfo {
  id: string;
  title: string;
  /** true — устройство не настоящее: ничего не печатает и не пробивает. */
  emulated: boolean;
}

export interface FiscalDevice extends DeviceInfo {
  execute(task: FiscalTask): Promise<FiscalResult>;
}

export interface ReceiptDocument {
  title: string;
  lines: string[];
  /** Данные для QR (ссылка ФНС) — печатается внизу чека. */
  qr?: string | null;
}

export interface ReceiptPrinter extends DeviceInfo {
  print(doc: ReceiptDocument): Promise<void>;
}

export interface CashDrawer extends DeviceInfo {
  open(): Promise<void>;
}

export interface Scales extends DeviceInfo {
  read(): Promise<{ grams: number; stable: boolean }>;
}

/** Сканер штрихкодов. USB-сканеры в режиме «клавиатура» работают без моста (касса ловит ввод сама); интерфейс — для COM/HID-сканеров. */
export interface Scanner extends DeviceInfo {
  onScan(cb: (code: string) => void): () => void;
}

export interface HardwareSet {
  scanner: Scanner;
  fiscal: FiscalDevice;
  printer: ReceiptPrinter;
  drawer: CashDrawer;
  scales: Scales;
}

export type HardwareKind = keyof HardwareSet;

export interface QueueStatus {
  online: boolean;
  queued: number;
  rejected: number;
}

/** Что страница кассы видит как window.hlebnoKassa (только на адресе ХЛЕБНО OS из настроек). */
export interface KassaBridge {
  version: string;
  /** Синхронное хранилище очереди чеков в журнале программы (переживает очистку браузерных данных). */
  queueStorage: { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void };
  hardware: {
    list(): Promise<Record<HardwareKind, DeviceInfo>>;
    fiscal(task: FiscalTask): Promise<FiscalResult>;
    print(doc: ReceiptDocument): Promise<void>;
    openDrawer(): Promise<void>;
    readScales(): Promise<{ grams: number; stable: boolean }>;
    onScan(cb: (code: string) => void): () => void;
  };
  onStatus(cb: (s: QueueStatus) => void): () => void;
}
