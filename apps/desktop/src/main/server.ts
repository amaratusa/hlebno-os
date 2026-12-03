/** Обращения программы к серверу ХЛЕБНО OS: проверка адреса, обмен кода привязки, проверка ключа кассы. fetch передаётся снаружи (в тестах — подделка). */
export type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ status: number; json(): Promise<unknown> }>;

export const API = "/api/v1";

/** Адрес должен отвечать как ХЛЕБНО OS: GET /terminal без входа возвращает JSON с полем `terminal`. Ловит опечатки вроде «.appl». */
export async function checkServer(f: Fetch, origin: string): Promise<{ ok: true } | { ok: false; error: string }> {
  let r;
  try { r = await f(`${origin}${API}/terminal`); } catch { return { ok: false, error: `Адрес ${origin} не отвечает. Проверьте, нет ли опечатки, и подключение к интернету` }; }
  try {
    const j = (await r.json()) as Record<string, unknown> | null;
    if (r.status === 200 && j && typeof j === "object" && "terminal" in j) return { ok: true };
  } catch { /* не JSON */ }
  return { ok: false, error: `По адресу ${origin} отвечает не ХЛЕБНО OS (код ${r.status}). Проверьте адрес` };
}

export type ExchangeResult = { ok: true; key: string; terminalName: string; outletName: string } | { ok: false; error: string; network?: boolean };

export async function exchangeCode(f: Fetch, origin: string, code: string, deviceName: string): Promise<ExchangeResult> {
  const clean = code.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(clean)) return { ok: false, error: "Код — 6 цифр" };
  let r;
  try {
    r = await f(`${origin}${API}/terminal/pair`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: clean, deviceName }) });
  } catch { return { ok: false, network: true, error: "Нет связи с сервером. Проверьте интернет и повторите" }; }
  let j: Record<string, unknown> = {};
  try { j = (await r.json()) as Record<string, unknown>; } catch { /* пусто */ }
  if (r.status === 201 && typeof j.terminalKey === "string") {
    const t = (j.terminal ?? {}) as { name?: string; outletName?: string };
    return { ok: true, key: j.terminalKey, terminalName: t.name ?? "", outletName: t.outletName ?? "" };
  }
  const msg = typeof (j.error as { message?: unknown } | undefined)?.message === "string" ? (j.error as { message: string }).message : "";
  return { ok: false, error: r.status === 429 ? msg || "Слишком много попыток. Подождите несколько минут" : msg || "Неверный или просроченный код" };
}

/** valid — касса жива; revoked — сервер ответил, а кассы по ключу нет (отключена); unknown — не удалось спросить (нет связи, 5xx). */
export async function checkKey(f: Fetch, origin: string): Promise<"valid" | "revoked" | "unknown"> {
  try {
    const r = await f(`${origin}${API}/terminal`);
    if (r.status !== 200) return "unknown";
    const j = (await r.json()) as { terminal?: unknown };
    return j && typeof j === "object" && "terminal" in j ? (j.terminal ? "valid" : "revoked") : "unknown";
  } catch { return "unknown"; }
}
