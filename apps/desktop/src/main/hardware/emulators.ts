import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { EmulatorAdapter } from "@os/lib/pos/fiscal";
import type { CashDrawer, FiscalDevice, ReceiptDocument, ReceiptPrinter, Scales, Scanner } from "../../shared/hardware";

/** ЭМУЛЯТОР ККТ: чеки не фискальные, ФН нет. Использует тот же эмулятор, что и сервер ОС. */
export class EmulatedFiscal implements FiscalDevice {
  readonly id = "fiscal-emulator";
  readonly title = "Эмулятор ККТ (чеки не фискальные)";
  readonly emulated = true;
  private a = new EmulatorAdapter();
  execute: FiscalDevice["execute"] = (t) => this.a.execute(t);
}

/** ЭМУЛЯТОР чекового принтера: ничего не печатает, пишет текст чека в файл журнала. */
export class EmulatedPrinter implements ReceiptPrinter {
  readonly id = "printer-emulator";
  readonly title = "Эмулятор принтера чеков (пишет в файл)";
  readonly emulated = true;
  constructor(private dir: string) {}
  async print(doc: ReceiptDocument) {
    mkdirSync(this.dir, { recursive: true });
    const text = [`=== ${doc.title} ===`, ...doc.lines, doc.qr ? `[QR] ${doc.qr}` : "", ""].join("\n");
    appendFileSync(join(this.dir, "printed-receipts.txt"), `${new Date().toISOString()}\n${text}\n`);
  }
}

/** ЭМУЛЯТОР денежного ящика: считает открытия. */
export class EmulatedDrawer implements CashDrawer {
  readonly id = "drawer-emulator";
  readonly title = "Эмулятор денежного ящика";
  readonly emulated = true;
  opened = 0;
  async open() { this.opened++; }
}

/** ЭМУЛЯТОР весов: случайный стабильный вес 250–1200 г. */
export class EmulatedScales implements Scales {
  readonly id = "scales-emulator";
  readonly title = "Эмулятор весов";
  readonly emulated = true;
  constructor(private gen: () => number = () => 250 + Math.round(Math.random() * 950)) {}
  async read() { return { grams: this.gen(), stable: true }; }
}

/** ЭМУЛЯТОР сканера: сам ничего не читает; emit() нужен тестам и смоук-проверке. */
export class EmulatedScanner implements Scanner {
  readonly id = "scanner-emulator";
  readonly title = "Эмулятор сканера (USB-сканеры в режиме клавиатуры работают и без него)";
  readonly emulated = true;
  private subs = new Set<(c: string) => void>();
  onScan(cb: (code: string) => void) { this.subs.add(cb); return () => { this.subs.delete(cb); }; }
  emit(code: string) { for (const s of this.subs) s(code); }
}
