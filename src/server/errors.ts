export class AppError extends Error {
  constructor(public status: number, message: string, public code: string = "error", public details?: unknown) {
    super(message);
  }
}

export const unauthorized = (m = "Требуется вход в систему") => new AppError(401, m, "unauthorized");
export const forbidden = (m = "Недостаточно прав") => new AppError(403, m, "forbidden");
export const notFound = (m = "Не найдено") => new AppError(404, m, "not_found");
export const badRequest = (m: string, details?: unknown) => new AppError(400, m, "bad_request", details);
export const conflict = (m: string) => new AppError(409, m, "conflict");
