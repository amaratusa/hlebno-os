/**
 * Периферия кассы: весы и банковский терминал. Здесь — общие интерфейсы и простые реализации.
 * Настоящие драйверы (весы MERTECH по COM/USB, терминал банка) подключаются на этапе 2 без изменения экрана кассы.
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

export interface CardPaymentResult { approved: boolean; rrn?: string | null; authCode?: string | null; message?: string }

export interface CardTerminalAdapter {
  readonly kind: "manual" | "emulator";
  readonly title: string;
  /** true — терминал не связан с кассой, кассир подтверждает оплату вручную. */
  readonly manualConfirm: boolean;
  pay(amountKop: number): Promise<CardPaymentResult>;
  refund(amountKop: number, rrn?: string | null): Promise<CardPaymentResult>;
}

/** Отдельный терминал банка: сумма набирается на терминале, кассир подтверждает «Оплата прошла». */
export class ManualCardTerminal implements CardTerminalAdapter {
  readonly kind = "manual" as const;
  readonly title = "Терминал банка (подтверждение вручную)";
  readonly manualConfirm = true;
  async pay(): Promise<CardPaymentResult> {
    return { approved: true, message: "Подтверждено кассиром" };
  }
  async refund(): Promise<CardPaymentResult> {
    return { approved: true, message: "Подтверждено кассиром" };
  }
}

/** Эмулятор терминала: одобряет оплату и выдаёт фиктивный RRN. */
export class EmulatorCardTerminal implements CardTerminalAdapter {
  readonly kind = "emulator" as const;
  readonly title = "Эмулятор терминала";
  readonly manualConfirm = false;
  async pay(): Promise<CardPaymentResult> {
    await new Promise((r) => setTimeout(r, 600));
    return { approved: true, rrn: String(Date.now()).slice(-12), authCode: String(Math.floor(100000 + Math.random() * 899999)) };
  }
  async refund(_amountKop: number, rrn?: string | null): Promise<CardPaymentResult> {
    await new Promise((r) => setTimeout(r, 600));
    return { approved: true, rrn: rrn ?? null };
  }
}
