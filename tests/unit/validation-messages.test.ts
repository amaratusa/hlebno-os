import { describe, expect, it } from "vitest";
import { humanizeApiError, humanizeApiMessage, humanizeFieldError, zodKind } from "@/lib/validation-messages";

describe("humanize validation", () => {
  it("переводит чаевые, вход и posSort и не трогает русский текст", () => {
    expect(humanizeApiMessage("confirmed: Invalid input: expected true")).toBe("Отметьте, что чаевые получены");
    expect(humanizeApiMessage("password: Too small: expected string to have >=1 characters")).toBe("Введите пароль");
    expect(humanizeApiMessage("email: Invalid email")).toBe("Укажите корректный email");
    expect(humanizeFieldError("posSort", "Invalid input: expected number, received null", "Порядок на кассе")).toBe("Укажите целое число или оставьте поле пустым");
    expect(humanizeApiMessage("Неверный пароль")).toBe("Неверный пароль");
  });

  it("для неизвестного поля даёт русский fallback с подписью, а не текст Zod", () => {
    expect(humanizeFieldError("warehouseId", "Invalid input: expected string, received null", "Склад")).toBe("Проверьте поле «Склад»");
    expect(humanizeApiMessage("sku: Invalid input: expected string, received null")).toBe("Проверьте поле «sku»");
    expect(zodKind("Invalid input: expected true")).toBe("invalid_value");
    expect(humanizeApiMessage("Invalid input: expected number, received null")).toBe("Неверный формат");
  });

  it("ошибки API по коду: смена статуса доставки — понятный текст вместо сырого", () => {
    const e = Object.assign(new Error("Статус доставки уже изменился — обновите кабинет"), { code: "delivery_status_changed", details: { currentStatus: "DELIVERED" } });
    expect(humanizeApiError(e)).toBe("Статус доставки уже изменился — список обновлён. Проверьте карточку заказа и повторите действие.");
    expect(humanizeApiError(Object.assign(new Error("Нет доступа"), { code: "forbidden" }))).toBe("Нет доступа");
    expect(humanizeApiError(null, "Ошибка")).toBe("Ошибка");
  });
});
