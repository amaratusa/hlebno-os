import "server-only";
import { notFound, redirect } from "next/navigation";
import { AppError } from "./errors";

/** Перевод ошибок сервисов в страницы 404 / 403 для серверных компонентов. */
export async function orNotFound<T>(p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (e) {
    if (e instanceof AppError && e.status === 404) notFound();
    if (e instanceof AppError && e.status === 403) redirect("/forbidden");
    throw e;
  }
}
