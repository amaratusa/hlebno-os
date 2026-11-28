import { PROVIDER_BY_ID, type ProviderInfo } from "@/lib/pos/payments";
import { EmulatorProvider } from "./emulator";
import { NotConnectedError, type AdapterConfig, type PaymentAdapter, type TestResult, type TxState } from "./types";

/**
 * Заготовка провайдера банка. Знает только список полей настроек (из каталога) и честно отвечает «не подключено».
 * Драйвер (запросы к API банка или локальному агенту терминала) пишется после выбора банка и заменяет заготовку в getAdapter.
 */
export class SkeletonProvider implements PaymentAdapter {
  readonly emulated = false;
  readonly id: string;
  constructor(private info: ProviderInfo, private cfg: AdapterConfig) {
    this.id = info.id;
  }
  private fail(): never {
    throw new NotConnectedError(`Провайдер «${this.info.title}» не подключён: драйвер добавим после выбора банка`);
  }
  async start(): Promise<TxState> { return this.fail(); }
  async status(): Promise<TxState> { return this.fail(); }
  async cancel(): Promise<TxState> { return this.fail(); }
  async refund(): Promise<TxState> { return this.fail(); }
  async test(): Promise<TestResult> {
    const missing = this.info.fields.filter((f) => f.required && !(f.secret ? this.cfg.secrets[f.key] : this.cfg.config[f.key])).map((f) => f.label);
    if (missing.length) return { ok: false, message: `Не подключено: не заполнены поля — ${missing.join("; ")}` };
    return { ok: false, message: "Не подключено: поля заполнены, но драйвер для этого провайдера ещё не написан, связь с банком не проверялась." };
  }
}

/** Адаптер провайдера по идентификатору. null — провайдера нет или он работает без адаптера (manual). */
export function getAdapter(providerId: string, cfg: AdapterConfig, now?: () => Date): PaymentAdapter | null {
  if (providerId === "emulator") return new EmulatorProvider(cfg, now);
  const info = PROVIDER_BY_ID.get(providerId);
  if (!info || info.kind !== "skeleton") return null;
  return new SkeletonProvider(info, cfg);
}
