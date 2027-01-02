import { formatRub } from "@/lib/money";

/**
 * Русские подписи к сырым сообщениям Zod («Invalid input…», «Too small…»).
 * Сначала поле, затем код ошибки, иначе «Проверьте поле «…»».
 * Уже русский текст сервера не переписываем.
 */

export const FIELD_VALIDATION_RU: Record<string, string> = {
  confirmed: "Отметьте, что чаевые получены",
  email: "Укажите корректный email",
  password: "Введите пароль",
  tipKop: "Укажите сумму чаевых",
  posSort: "Укажите целое число или оставьте поле пустым",
  code: "Введите код подтверждения",
};

const RAW_ZOD = /invalid input|too small|too big|invalid email|invalid string|invalid enum|unrecognized key|expected (string|number|boolean|integer|bigint|date|array|object|true|false)|received (null|undefined|nan)/i;

export type ZodKind = "invalid_value" | "invalid_type" | "too_small" | "too_big" | "invalid_format" | "other";

export function isRawZodText(message: string): boolean {
  return RAW_ZOD.test(message);
}

export function zodKind(message: string): ZodKind {
  const m = message.toLowerCase();
  if (m.includes("expected true") || m.includes("expected false")) return "invalid_value";
  if (m.includes("too small")) return "too_small";
  if (m.includes("too big")) return "too_big";
  if (m.includes("invalid email") || m.includes("invalid format")) return "invalid_format";
  if (m.includes("invalid input") || m.includes("expected ") || m.includes("received ")) return "invalid_type";
  return "other";
}

function codeFallback(kind: ZodKind): string {
  switch (kind) {
    case "invalid_value":
      return "Недопустимое значение";
    case "invalid_type":
      return "Неверный формат";
    case "too_small":
      return "Слишком короткое значение";
    case "too_big":
      return "Слишком длинное значение";
    case "invalid_format":
      return "Неверный формат";
    case "other":
      return "Проверьте введённые данные";
    default: {
      const neverKind: never = kind;
      return neverKind;
    }
  }
}

function leaf(field: string): string {
  const parts = field.split(".").filter(Boolean);
  return parts[parts.length - 1] ?? field;
}

/** Сообщение у конкретного поля. label — подпись из формы, если её нет, в запас идёт имя поля. */
export function humanizeFieldError(field: string, message: string, label?: string): string {
  if (!message || !isRawZodText(message)) return message;
  const name = leaf(field);
  if (FIELD_VALIDATION_RU[name]) return FIELD_VALIDATION_RU[name];
  const title = (label?.trim() || name).replace(/[«»]/g, "");
  return `Проверьте поле «${title}»`;
}

export function humanizeFieldErrors(fieldErrors: Record<string, string[] | undefined> | undefined, labels?: Record<string, string>): Record<string, string[]> {
  if (!fieldErrors) return {};
  const out: Record<string, string[]> = {};
  for (const [field, messages] of Object.entries(fieldErrors)) {
    out[field] = (messages ?? []).map((message) => humanizeFieldError(field, message, labels?.[field]));
  }
  return out;
}

/** Сводка API вида «confirmed: Invalid input: expected true». */
export function humanizeApiMessage(message: string | null | undefined): string {
  const text = message?.trim() || "Проверьте введённые данные";
  if (!isRawZodText(text)) return text;
  const split = text.match(/^([\w.]+):\s+(.+)$/);
  if (split && isRawZodText(split[2])) return humanizeFieldError(split[1], split[2]);
  return codeFallback(zodKind(text));
}

/** Ошибка API с кодом (ApiError из api-client) — описана структурно, чтобы не было циклического импорта. */
export type ApiErrorLike = { message?: string; code?: string; details?: unknown };

type CodeMessage = (details: Record<string, unknown>) => string;

/** Подписи кнопок кабинета курьера для статусов, в которые можно перейти. */
const COURIER_ACTION_RU: Record<string, string> = { PICKED_UP: "Забрал", IN_TRANSIT: "В пути", DELIVERED: "Доставил", FAILED: "Не доставлено", PROBLEM: "Проблема" };

function kop(details: Record<string, unknown>, key: string): number | null {
  const v = details[key];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** Понятные тексты на коды ошибок API: что случилось и что сделать. Сырой текст сервера не показываем. */
export const API_CODE_MESSAGES_RU: Record<string, CodeMessage> = {
  delivery_status_changed: () => "Статус доставки уже изменился — список обновлён. Проверьте карточку заказа и повторите действие.",
  delivery_invalid_transition: (d) => {
    const allowed = Array.isArray(d.allowed) ? d.allowed.map((s) => COURIER_ACTION_RU[String(s)]).filter(Boolean) : [];
    const next = allowed.length ? ` Сейчас можно: ${allowed.map((a) => `«${a}»`).join(", ")}.` : "";
    return `Это действие сейчас недоступно: статусы идут по порядку «Забрал» → «В пути» → «Доставил». Список обновлён.${next}`;
  },
  // Наложенный платёж (QA11-BUG-6): «Доставил» только после подтверждения всей суммы.
  cash_not_collected: (d) => {
    const due = kop(d, "cashToCollectKop");
    return `Сначала подтвердите наложенный платёж: введите полученную сумму${due != null ? ` (${formatRub(due)})` : ""} и нажмите «Принял наличные», потом снова отметьте доставку.`;
  },
  cash_short: (d) => {
    const due = kop(d, "cashToCollectKop");
    const got = kop(d, "cashCollectedKop");
    const head = due != null && got != null ? `Принято ${formatRub(got)} из ${formatRub(due)}.` : "Принято меньше суммы наложенного платежа.";
    return `${head} Если получили всю сумму — исправьте её и снова нажмите «Принял наличные». Если клиент заплатил меньше — отметьте проблему по доставке.`;
  },
};

/** Сообщение для тоста по ошибке API: сначала по коду, затем русский текст сервера, иначе fallback. */
export function humanizeApiError(err: unknown, fallback = "Не удалось выполнить действие"): string {
  if (!err || typeof err !== "object") return fallback;
  const e = err as ApiErrorLike;
  const byCode = e.code ? API_CODE_MESSAGES_RU[e.code] : undefined;
  if (byCode) return byCode(e.details && typeof e.details === "object" ? (e.details as Record<string, unknown>) : {});
  return e.message ? humanizeApiMessage(e.message) : fallback;
}
