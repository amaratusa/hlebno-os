/**
 * Платежи кассы: банковский терминал и СБП. Здесь — то, что одинаково нужно кассе (браузер), настройкам и серверу:
 * каталог провайдеров с полями настроек, статусы, правила эмулятора. Модуль чистый, без доступа к БД и секретам.
 *
 * Принцип: касса говорит с провайдером только через адаптер (src/server/payments). Какой банк стоит за терминалом
 * или СБП, кассе всё равно: смена банка — это смена провайдера в настройках точки, а не правка кассы.
 */

export type PaymentChannel = "CARD" | "SBP";
export type PaymentTxStatus = "PENDING" | "APPROVED" | "DECLINED" | "CANCELLED" | "EXPIRED" | "ERROR";

export const FINAL_STATUSES: PaymentTxStatus[] = ["APPROVED", "DECLINED", "CANCELLED", "EXPIRED", "ERROR"];
export const isFinal = (s: PaymentTxStatus) => FINAL_STATUSES.includes(s);

export const TX_STATUS_LABELS: Record<PaymentTxStatus, string> = {
  PENDING: "Ждём оплату", APPROVED: "Одобрено", DECLINED: "Отклонено", CANCELLED: "Отменено", EXPIRED: "Время вышло", ERROR: "Ошибка",
};
export const CHANNEL_LABELS: Record<PaymentChannel, string> = { CARD: "Карта", SBP: "СБП" };

/** Как часто касса спрашивает статус платежа. */
export const POLL_MS = 1500;
/** Сколько секунд по умолчанию ждём покупателя / терминал. */
export const DEFAULT_CARD_TIMEOUT_SEC = 90;
export const DEFAULT_SBP_TIMEOUT_SEC = 300;

export type ProviderId = "manual" | "emulator" | "sber-smartpos" | "arcus2" | "inpas-dc" | "tbank-sbp" | "tochka-sbp" | "alfa-sbp";

export interface ProviderField {
  key: string;
  label: string;
  /** Секрет: хранится зашифрованно, на клиент не возвращается. */
  secret?: boolean;
  required?: boolean;
  placeholder?: string;
  hint?: string;
  type?: "text" | "number" | "url";
  /** Поле относится только к одному каналу (у провайдера для карты и СБП сразу, например у эмулятора). */
  channel?: PaymentChannel;
  /** Название поля сверено с документацией банка. false — по описаниям третьих лиц, уточнить у банка. */
  verified: boolean;
}

export interface ProviderInfo {
  id: ProviderId;
  title: string;
  channels: PaymentChannel[];
  /** manual — без связи кассы с терминалом; emulator — для демо; skeleton — заготовка, драйвер появится после выбора банка. */
  kind: "manual" | "emulator" | "skeleton";
  /** Адаптер реально работает (manual и эмулятор). У заготовок всегда false: «подключено» не показываем. */
  implemented: boolean;
  /** Где выполняется обмен с банком/терминалом. */
  transport: "none" | "server" | "local-agent";
  summary: string;
  /** Что нужно от банка и какую схему подключения предполагает провайдер. */
  needs: string;
  docsUrl?: string;
  fields: ProviderField[];
}


export const PROVIDERS: ProviderInfo[] = [
  {
    id: "manual", title: "Отдельный терминал банка (подтверждение вручную)", channels: ["CARD"], kind: "manual", implemented: true, transport: "none",
    summary: "Касса не связана с терминалом: кассир набирает сумму на терминале и отмечает «Одобрено». Так работает сейчас.",
    needs: "Ничего: подходит любой терминал.", fields: [],
  },
  {
    id: "emulator", title: "Эмулятор (демо)", channels: ["CARD", "SBP"], kind: "emulator", implemented: true, transport: "server",
    summary: "Имитация банка для обучения кассиров и проверки кассы. Деньги не списываются, QR не оплачивается в приложении банка. Копейки управляют исходом: …13 — отказ, …14 — терминал не отвечает.",
    needs: "Ничего. Не использовать на живой точке.",
    fields: [
      { key: "cardDelaySec", label: "Карта: через сколько секунд терминал «одобряет» (0–30)", type: "number", placeholder: "3", channel: "CARD", verified: true },
      { key: "sbpAutoPaySec", label: "СБП: автоматически «оплатить» через N секунд (0 — ждать кнопку «Клиент оплатил»)", type: "number", placeholder: "0", channel: "SBP", verified: true },
    ],
  },
  {
    id: "sber-smartpos", title: "Сбербанк: терминал, подключённый к кассе (SmartPOS / драйвер pilot_nt, sbrf)", channels: ["CARD"], kind: "skeleton", implemented: false, transport: "local-agent",
    summary: "Терминал Сбербанка на кассовом компьютере: драйвер банка принимает сумму и возвращает RRN, код авторизации и текст слипа. Касса в браузере ходит в локальный агент на этом компьютере.",
    needs: "Договор эквайринга, терминал с включённым режимом интеграции с кассой, драйвер/библиотека от менеджера банка, TID терминала. Протокол и состав SDK уточнить у банка: публичной спецификации нет.",
    docsUrl: "https://kb.gbsmarket.ru/podderzhivaemye-ekvajring-terminaly/",
    fields: [
      { key: "agentUrl", label: "Адрес локального агента на кассовом ПК", type: "url", required: true, placeholder: "http://127.0.0.1:PORT", hint: "Агент пока не написан: адрес появится после выбора банка", verified: false },
      { key: "agentToken", label: "Токен доступа к агенту", secret: true, verified: false },
      { key: "terminalId", label: "Номер терминала (TID)", required: true, placeholder: "8 цифр", verified: false },
      { key: "currencyCode", label: "Код валюты", placeholder: "643", hint: "643 — рубль", verified: true },
    ],
  },
  {
    id: "arcus2", title: "Ingenico + Arcus 2 (терминалы Т-Банка, Альфа-Банка и других банков)", channels: ["CARD"], kind: "skeleton", implemented: false, transport: "local-agent",
    summary: "Arcus 2 CAP — библиотека на кассовом ПК, которая передаёт терминалу Ingenico код операции, сумму и код валюты и возвращает результат. Подключение терминала по USB, RS-232 или TCP/IP.",
    needs: "Терминал Ingenico с приложением Arcus 2 от банка-эквайера, библиотека Arcus 2 CAP и инструкция банка, TID и MID.",
    docsUrl: "https://acquiring.su/download/Rukovodstvo_administratora_po_integracii_i_nastroike_ARCUS2_Ingenico.pdf",
    fields: [
      { key: "agentUrl", label: "Адрес локального агента на кассовом ПК", type: "url", required: true, placeholder: "http://127.0.0.1:PORT", hint: "Агент пока не написан", verified: false },
      { key: "agentToken", label: "Токен доступа к агенту", secret: true, verified: false },
      { key: "terminalId", label: "Номер терминала (TID)", required: true, verified: false },
      { key: "transport", label: "Подключение терминала", placeholder: "USB / RS-232 / TCP", hint: "Зависит от модели и настроек банка", verified: false },
      { key: "currencyCode", label: "Код валюты", placeholder: "643", verified: true },
    ],
  },
  {
    id: "inpas-dc", title: "Инпас SmartSale через DualConnector (терминалы PAX, Verifone)", channels: ["CARD"], kind: "skeleton", implemented: false, transport: "local-agent",
    summary: "Служба DC Service из Inpas DualConnector 2.0 обменивается с кассой запросами по HTTP: оплата, возврат по RRN, отмена, сверка итогов. Терминал подключается по COM или IP (настраивается в DC Control).",
    needs: "Терминал с ПО Inpas SmartSale, установленный DualConnector 2.0, Terminal ID. Настройку связи с банком делает банк-эквайер.",
    docsUrl: "https://kb.gbsmarket.ru/podklyuchenie-ekvajring-terminalov-po-protokolu-inpas/",
    fields: [
      { key: "agentUrl", label: "Адрес службы DC Service", type: "url", required: true, placeholder: "http://127.0.0.1:PORT", hint: "Порт смотрите в настройках DualConnector", verified: false },
      { key: "terminalId", label: "Terminal ID", required: true, hint: "Виден в журнале DualConnector и в настройках терминала", verified: true },
      { key: "operationCode", label: "Код операции оплаты", placeholder: "1", verified: true },
      { key: "currencyCode", label: "Код валюты", placeholder: "643", verified: true },
    ],
  },
  {
    id: "tbank-sbp", title: "Т-Банк (Т-Бизнес): СБП, динамический QR", channels: ["SBP"], kind: "skeleton", implemented: false, transport: "server",
    summary: "Интернет-эквайринг Т-Бизнеса: Init создаёт платёж, GetQr возвращает ссылку для QR (PAYLOAD), GetState и уведомления сообщают об оплате, Cancel — возврат. Запросы подписываются Token (SHA-256).",
    needs: "Расчётный счёт в Т-Бизнесе, подключённый интернет-эквайринг и СБП, TerminalKey и пароль терминала из личного кабинета, адрес для уведомлений.",
    docsUrl: "https://developer.tbank.ru/eacq/api/get-qr",
    fields: [
      { key: "terminalKey", label: "TerminalKey", required: true, hint: "ЛК → Интернет-эквайринг → Магазины → Терминалы", verified: true },
      { key: "password", label: "Пароль терминала (SecretKey)", secret: true, required: true, verified: true },
      { key: "notificationUrl", label: "Адрес уведомлений (NotificationURL)", type: "url", placeholder: "https://…/api/v1/payments/webhook/tbank", hint: "Вебхука в системе пока нет: статус опрашивается", verified: true },
    ],
  },
  {
    id: "tochka-sbp", title: "Точка: СБП, динамический QR", channels: ["SBP"], kind: "skeleton", implemented: false, transport: "server",
    summary: "Точка.API: регистрация QR (qrcType 02 — динамический, сумма в копейках, ttl в минутах), получение статуса и возврат по СБП. Нужны права ReadSBPData и EditSBPData.",
    needs: "Счёт в Точке, зарегистрированное в СБП юрлицо и торговая точка (merchantId), JWT-токен или OAuth, accountId вида «номер счёта/БИК».",
    docsUrl: "https://developers.tochka.com/docs/tochka-api/opisanie-metodov/sbp-sistema-bystryh-platezhej",
    fields: [
      { key: "jwtToken", label: "JWT-токен Точка.API", secret: true, required: true, verified: true },
      { key: "customerCode", label: "customerCode", required: true, verified: true },
      { key: "merchantId", label: "merchantId (ТСП в СБП)", required: true, verified: true },
      { key: "accountId", label: "accountId", required: true, placeholder: "40802810…/044525104", hint: "Номер счёта и БИК через слеш", verified: true },
    ],
  },
  {
    id: "alfa-sbp", title: "Альфа-Банк: СБП, динамический QR", channels: ["SBP"], kind: "skeleton", implemented: false, transport: "server",
    summary: "Альфа API: динамический QR создаётся запросом POST /sbp/jp/v1/qrcs, статус — GET /sbp/jp/v1/qrc-status. Авторизация по клиентскому сертификату (mTLS).",
    needs: "Счёт и Альфа-Бизнес, подключение СБП и доступ к порталу разработчиков, клиентский сертификат и ключ. Точные поля уточнить у менеджера банка.",
    docsUrl: "https://developers.alfabank.ru/products/alfa-api/documentation/articles/connection/articles/instruction/instruction",
    fields: [
      { key: "merchantId", label: "Идентификатор ТСП в СБП", required: true, verified: false },
      { key: "accountNumber", label: "Расчётный счёт для зачисления", required: true, verified: false },
      { key: "clientCert", label: "Клиентский сертификат (PEM)", secret: true, required: true, verified: false },
      { key: "clientKey", label: "Закрытый ключ сертификата (PEM)", secret: true, required: true, verified: false },
    ],
  },
];

export const PROVIDER_BY_ID = new Map<string, ProviderInfo>(PROVIDERS.map((p) => [p.id, p]));
export const providersFor = (channel: PaymentChannel) => PROVIDERS.filter((p) => p.channels.includes(channel));

/** Выбранный провайдер, как он работает на кассе. Заготовки без драйвера на кассе ведут себя как «нет»: карта — вручную, СБП — недоступна. */
export interface EffectiveChannel {
  /** provider — касса передаёт сумму провайдеру; manual — кассир подтверждает сам; none — способ недоступен. */
  mode: "provider" | "manual" | "none";
  provider: ProviderId | null;
  title: string;
  emulated: boolean;
  /** Выбран провайдер без драйвера: показываем «не подключено». */
  notConnected: boolean;
  /** Почему способ недоступен или работает вручную (для кассира). */
  reason: string | null;
}

export function effectiveChannel(channel: PaymentChannel, chosen: string | null | undefined): EffectiveChannel {
  const info = chosen ? PROVIDER_BY_ID.get(chosen) : undefined;
  if (info && info.implemented && info.id !== "manual" && info.channels.includes(channel)) {
    return { mode: "provider", provider: info.id, title: info.title, emulated: info.kind === "emulator", notConnected: false, reason: null };
  }
  const notConnected = !!info && info.kind === "skeleton" && info.channels.includes(channel);
  if (channel === "CARD") {
    return {
      mode: "manual", provider: "manual", title: PROVIDER_BY_ID.get("manual")!.title, emulated: false, notConnected,
      reason: notConnected ? `Провайдер «${info!.title}» не подключён: карту подтверждает кассир вручную` : null,
    };
  }
  return {
    mode: "none", provider: null, title: "СБП не подключён", emulated: false, notConnected,
    reason: notConnected ? `Провайдер «${info!.title}» не подключён: оплата по СБП недоступна` : "СБП не подключён к этой точке",
  };
}

/** Исход эмулятора по копейкам суммы: …13 — отказ банка, …14 — терминал не отвечает (оплата зависает до таймаута). */
export function emulatorOutcome(amountKop: number): "approve" | "decline" | "timeout" {
  const k = Math.abs(amountKop) % 100;
  if (k === 13) return "decline";
  if (k === 14) return "timeout";
  return "approve";
}

/** Платёжная ссылка эмулятора: сразу видно, что это не настоящий QR СБП. */
export const emulatorSbpLink = (txId: string, amountKop: number) => `hlebno-emulator://sbp/${txId}?sum=${(amountKop / 100).toFixed(2)}&cur=RUB&demo=1`;

/** Что касса узнаёт о платежах точки: способ работы карты и СБП. Секретов и полей настройки здесь нет. */
export interface PosPayments {
  card: EffectiveChannel & { allowManual: boolean; timeoutSec: number };
  sbp: EffectiveChannel & { timeoutSec: number };
}

/** Маска карты для отчётов: только первые 4–6 и последние 4 цифры уже приходят от банка, остальное не храним. */
export function maskPan(pan: string): string {
  const d = pan.replace(/\D/g, "");
  if (d.length < 10) return "****";
  return `${d.slice(0, 6)}******${d.slice(-4)}`;
}

/** Состояние платежа для кассы (без служебных полей провайдера). */
export interface PaymentView {
  id: string;
  channel: PaymentChannel;
  kind: "PAYMENT" | "REFUND";
  status: PaymentTxStatus;
  amountKop: number;
  provider: string;
  providerTitle: string;
  emulated: boolean;
  manual: boolean;
  qrPayload: string | null;
  rrn: string | null;
  authCode: string | null;
  maskedPan: string | null;
  cardBrand: string | null;
  slipText: string | null;
  message: string | null;
  expiresAt: string | null;
  createdAt: string;
  receiptId: string | null;
}

/** Сколько секунд осталось до конца ожидания (не меньше 0). */
export function secondsLeft(expiresAt: string | null, now = Date.now()): number | null {
  if (!expiresAt) return null;
  return Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now) / 1000));
}

export const fmtCountdown = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
