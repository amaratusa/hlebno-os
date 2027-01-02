"use client";

import { humanizeApiMessage } from "@/lib/validation-messages";

export class ApiError extends Error {
  constructor(public status: number, message: string, public details?: { fieldErrors?: Record<string, string[]> }, public code?: string) {
    super(message);
  }
}

/** Вызов внутреннего REST API. Бросает ApiError с русским сообщением сервера. */
export async function api<T = unknown>(method: "GET" | "POST" | "PATCH" | "DELETE", url: string, body?: unknown): Promise<T> {
  const isForm = typeof FormData !== "undefined" && body instanceof FormData;
  const res = await fetch(url.startsWith("/api") ? url : `/api/v1${url}`, {
    method,
    headers: body && !isForm ? { "Content-Type": "application/json" } : undefined,
    body: body ? (isForm ? (body as FormData) : JSON.stringify(body)) : undefined,
    credentials: "same-origin",
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    if (res.status === 401 && typeof window !== "undefined" && !url.includes("/auth/")) {
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- полная перезагрузка сбрасывает клиентское состояние после смены сессии
      window.location.href = "/login";
    }
    throw new ApiError(res.status, humanizeApiMessage(data?.error?.message ?? `Ошибка ${res.status}`), data?.error?.details, data?.error?.code);
  }
  return data as T;
}
