/**
 * Периферия кассы: весы. Здесь — общие интерфейсы и простые реализации.
 * Настоящий драйвер весов MERTECH по COM/USB подключается после проверки на весах без изменения экрана кассы.
 * Банковский терминал и СБП — отдельно: src/server/payments (провайдеры) и src/lib/pos/payments.ts (каталог).
 */

export interface ScaleReading { grams: number; stable: boolean }

export interface ScaleAdapter {
  readonly kind: "manual" | "emulator" | "serial";
  readonly title: string;
  /** Прочитать вес. Бросает Error с русским текстом, если весы недоступны. */
  read(): Promise<ScaleReading>;
}

/** Без весов: вес вводит кассир. */
export class ManualScale implements ScaleAdapter {
  readonly kind = "manual" as const;
  readonly title = "Ввод вручную";
  async read(): Promise<ScaleReading> {
    throw new Error("Весы не подключены — введите вес вручную");
  }
}

/** Эмулятор весов для демо: стабильный вес 250–1200 г. */
export class EmulatorScale implements ScaleAdapter {
  readonly kind = "emulator" as const;
  readonly title = "Эмулятор весов";
  constructor(private gen: () => number = () => 250 + Math.round(Math.random() * 950)) {}
  async read(): Promise<ScaleReading> {
    await new Promise((r) => setTimeout(r, 300));
    return { grams: this.gen(), stable: true };
  }
}

/**
 * Заготовка для весов MERTECH (M-ER) через Web Serial API браузера Chrome.
 * Протокол обмена зависит от модели и прошивки, поэтому драйвер включается после проверки на реальных весах.
 */
export class SerialScaleStub implements ScaleAdapter {
  readonly kind = "serial" as const;
  readonly title = "Весы MERTECH (USB/COM)";
  async read(): Promise<ScaleReading> {
    throw new Error("Драйвер весов MERTECH подключим после проверки на ваших весах. Пока введите вес вручную");
  }
}
