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
