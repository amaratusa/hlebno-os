/**
 * Единый интерфейс оператора ЭДО. Сервис ЭДО (services/edo.ts) знает только его: какой оператор стоит за адаптером,
 * определяется настройкой. Сейчас реализован только «Эмулятор ЭДО» (ничего не уходит наружу, КЭП не используется);
 * адаптеры Диадок и СБИС — заглушки, которые честно отвечают «не реализовано».
 */
export type EdoOperatorId = "EMULATOR" | "DIADOC" | "SABY";
export type EdoRemoteStatus = "NEW" | "ACCEPTED" | "REJECTED" | "NEEDS_CLARIFICATION";

export interface EdoRemoteDoc { externalId: string; receivedAt: Date; status: EdoRemoteStatus }
export interface EdoSigner { userId: string; name: string }
export interface EdoActionResult {
  status: EdoRemoteStatus;
  at: Date;
  /** true — подпись имитирована, юридической силы нет. */
  emulated: boolean;
  /** Идентификатор операции у оператора (для эмулятора — пусто). */
  reference?: string;
}
export interface EdoAdapterStatus {
  state: "READY" | "NOT_CONFIGURED" | "NOT_IMPLEMENTED" | "ERROR";
  message: string;
}

export interface EdoAdapter {
  readonly id: EdoOperatorId;
  readonly title: string;
  /** true — это эмулятор: интерфейс обязан это показывать. */
  readonly emulated: boolean;
  status(): Promise<EdoAdapterStatus>;
  /** Входящие документы (новые и обработанные). Только УПД/счета-фактуры ФНС. */
  listIncoming(opts?: { since?: Date }): Promise<EdoRemoteDoc[]>;
  /** XML титула продавца (ФНС 5.03) в виде текста. */
  downloadXml(externalId: string): Promise<string>;
  /** Подписать титул покупателя (принять документ). */
  accept(externalId: string, signer: EdoSigner): Promise<EdoActionResult>;
  /** Отказать в подписании с причиной. */
  reject(externalId: string, reason: string, signer: EdoSigner): Promise<EdoActionResult>;
  /** Запросить уточнение (поставщик должен выпустить исправленный документ). */
  requestClarification(externalId: string, reason: string, signer: EdoSigner): Promise<EdoActionResult>;
  getStatus(externalId: string): Promise<EdoRemoteStatus>;
}

export class EdoAdapterError extends Error {
  constructor(message: string, public code: "not_implemented" | "not_configured" | "not_found" | "bad_state" = "bad_state") {
    super(message);
  }
}
