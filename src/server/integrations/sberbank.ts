import { createHash } from "node:crypto";
import { Agent } from "undici";
import { db } from "../db";
import { logSync } from "./http";
import { parseDateOnly, addDays } from "@/lib/dates";

/**
 * Сбербанк — СберБизнес API (Sber API, https://developers.sber.ru/docs/ru/sber-api/overview).
 * Авторизация: OAuth2 (authorization code) + обязательный mTLS-сертификат организации,
 * выданный в СберБизнесе. Для выписки в scope нужен сервис GET_STATEMENT_ACCOUNT.
 *
 * Переменные окружения (боевой режим):
 *  - SBERBANK_CLIENT_ID, SBERBANK_CLIENT_SECRET — данные приложения из кабинета Sber API;
 *  - SBERBANK_ACCESS_TOKEN — access_token, полученный после авторизации пользователя СберБизнес ID;
 *  - SBERBANK_CERT_PEM, SBERBANK_KEY_PEM — mTLS-сертификат и ключ (PEM);
 *  - SBERBANK_API_BASE (необязательно) — адрес API; по умолчанию песочница.
 * Пока ключей нет — sberbankConfigured() === false, и раздел «Банк» работает в режиме «Мок / Песочница».
 *
 * ВАЖНО: пути и поля ответа ниже взяты из публичной документации («Получение выписки по счёту»:
 * GET /fintech/api/v2/statement/transactions?accountNumber&statementDate&page). При выдаче боевых
 * доступов Сбера их нужно сверить со спецификацией из кабинета, прежде чем включать боевой режим.
 */
const base = () => (process.env.SBERBANK_API_BASE ?? "https://iftfintech.testsbi.sberbank.ru:9443").replace(/\/$/, "");

export const SBERBANK_ENV = ["SBERBANK_CLIENT_ID", "SBERBANK_CLIENT_SECRET", "SBERBANK_ACCESS_TOKEN", "SBERBANK_CERT_PEM", "SBERBANK_KEY_PEM", "SBERBANK_API_BASE (необязательно)"];

export const sberbankConfigured = () =>
  !!(process.env.SBERBANK_CLIENT_ID && process.env.SBERBANK_CLIENT_SECRET && process.env.SBERBANK_ACCESS_TOKEN && process.env.SBERBANK_CERT_PEM && process.env.SBERBANK_KEY_PEM);

let agent: Agent | null = null;
function mtls() {
  if (!agent) agent = new Agent({ connect: { cert: process.env.SBERBANK_CERT_PEM, key: process.env.SBERBANK_KEY_PEM } });
  return agent;
}

async function sberGet<T>(path: string, query: Record<string, string>): Promise<T> {
  const url = `${base()}${path}?${new URLSearchParams(query).toString()}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${process.env.SBERBANK_ACCESS_TOKEN}`, Accept: "application/json" },
    // @ts-expect-error dispatcher — расширение undici для mTLS
    dispatcher: mtls(),
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`СберБизнес API: HTTP ${res.status} ${text.slice(0, 200)}`);
  return (text ? JSON.parse(text) : {}) as T;
}

/** Операция выписки (поля сверить со спецификацией при выдаче доступов). */
interface SberTx {
  uuid?: string;
  operationDate?: string;
  direction?: "CREDIT" | "DEBIT" | string;
  paymentPurpose?: string;
  amountRub?: { amount?: number | string };
  amount?: { amount?: number | string };
  rurTransfer?: { payerName?: string; payeeName?: string };
}

export async function sberbankCheck() {
  if (!sberbankConfigured()) throw new Error("СберБизнес API не настроен");
  return { ok: true, message: "Ключи СберБизнес API заданы; проверка выполняется загрузкой выписки" };
}

/** Загрузка выписки за период (по дням, постранично) в счёт ладно. OS. Без дублей: ключ — uuid операции. */
export async function sberbankSyncStatement(p: { sberAccountId: string; accountId: string; from: string; to: string; userId: string }) {
  const acc = await db.account.findUnique({ where: { id: p.accountId } });
  if (!acc) throw new Error("Счёт ладно. OS не найден");
  const accountNumber = p.sberAccountId.split("/")[0].replace(/[^0-9]/g, "");
  let created = 0, skipped = 0, total = 0;
  for (let d = p.from; d <= p.to; d = addDays(d, 1)) {
    for (let page = 1; page <= 50; page++) {
      const r = await sberGet<{ transactions?: SberTx[] }>("/fintech/api/v2/statement/transactions", { accountNumber, statementDate: d, page: String(page) });
      const txs = r.transactions ?? [];
      total += txs.length;
      for (const t of txs) {
        const rub = Number(t.amountRub?.amount ?? t.amount?.amount ?? NaN);
        const date = (t.operationDate ?? d).slice(0, 10);
        if (!Number.isFinite(rub) || rub === 0) { skipped++; continue; }
        const income = t.direction === "CREDIT";
        const hash = createHash("sha256").update(`sberbank|${t.uuid ?? `${date}|${rub}|${t.paymentPurpose}`}`).digest("hex").slice(0, 40);
        try {
          await db.transaction.create({
            data: {
              legalEntityId: acc.legalEntityId, accountId: acc.id, kind: income ? "INCOME" : "EXPENSE", status: "COMPLETED",
              amountKop: BigInt(Math.round(Math.abs(rub) * 100)), date: parseDateOnly(date),
              description: (t.paymentPurpose ?? "Операция по выписке Сбербанка").slice(0, 500),
              counterparty: (income ? t.rurTransfer?.payerName : t.rurTransfer?.payeeName) ?? null, importHash: hash, createdById: p.userId,
            },
          });
          created++;
        } catch (e) {
          if ((e as { code?: string }).code === "P2002") skipped++;
          else throw e;
        }
      }
      if (txs.length === 0) break;
    }
  }
  await logSync("sberbank", "statement", "OK", `Выписка ${p.from}…${p.to}: загружено ${created}, пропущено ${skipped}`, { total });
  return { created, skipped, total };
}
