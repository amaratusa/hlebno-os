import { createHash } from "node:crypto";
import { db } from "../db";
import { json, logSync, request } from "./http";
import { parseDateOnly } from "@/lib/dates";
import { parseRubles } from "@/lib/money";

/**
 * Точка Банк (Tochka API, Open Banking v1.0). Авторизация — JWT-ключ из интернет-банка
 * (Bearer). Разрешения: ReadAccountsBasic, ReadBalances, ReadStatements.
 * Документация: https://developers.tochka.com/docs/tochka-api/
 */
const base = () => (process.env.TOCHKA_API_BASE ?? "https://enter.tochka.com/uapi/open-banking/v1.0").replace(/\/$/, "");
const headers = () => ({ Authorization: `Bearer ${process.env.TOCHKA_API_TOKEN}`, "Content-Type": "application/json" });

export const tochkaConfigured = () => !!process.env.TOCHKA_API_TOKEN;

interface TochkaAccount { accountId: string; currency?: string; accountType?: string; accountDetails?: { name?: string; identification?: string }[] }

export async function tochkaAccounts() {
  const r = await json<{ Data?: { Account?: TochkaAccount[] } }>(await request(`${base()}/accounts`, { headers: headers() }));
  return (r.Data?.Account ?? []).map((a) => ({ accountId: a.accountId, currency: a.currency ?? "RUB", name: a.accountDetails?.[0]?.name ?? a.accountId }));
}

export async function tochkaBalances() {
  const r = await json<{ Data?: { Balance?: { accountId: string; type?: string; Amount?: { amount?: number | string; currency?: string }; dateTime?: string }[] } }>(
    await request(`${base()}/balances`, { headers: headers() }),
  );
  return (r.Data?.Balance ?? []).map((b) => ({ accountId: b.accountId, type: b.type ?? null, amountKop: parseRubles(String(b.Amount?.amount ?? "0")) ?? 0, at: b.dateTime ?? null }));
}

export async function tochkaCheck() {
  const accounts = await tochkaAccounts();
  return { ok: true, message: `Подключено: счетов ${accounts.length}`, details: { accounts } };
}

interface TochkaTx {
  transactionId?: string;
  creditDebitIndicator?: string;
  status?: string;
  documentProcessDate?: string;
  description?: string;
  Amount?: { amount?: number | string };
  CreditorParty?: { name?: string; inn?: string };
  DebtorParty?: { name?: string; inn?: string };
}

/**
 * Загрузка выписки по счёту Точки в связанный счёт ХЛЕБНО OS. Выписка формируется асинхронно:
 * POST /statements → ожидание → GET /accounts/{id}/statements/{statementId}. Повторная загрузка
 * не создаёт дублей (ключ — transactionId).
 */
export async function tochkaSyncStatement(p: { tochkaAccountId: string; accountId: string; from: string; to: string; userId: string }) {
  const acc = await db.account.findUnique({ where: { id: p.accountId } });
  if (!acc) throw new Error("Счёт ХЛЕБНО OS не найден");
  const init = await json<{ Data?: { Statement?: { statementId?: string } } }>(
    await request(`${base()}/statements`, {
      method: "POST", headers: headers(),
      body: JSON.stringify({ Data: { Statement: { accountId: p.tochkaAccountId, startDateTime: p.from, endDateTime: p.to } } }),
    }),
  );
  const statementId = init.Data?.Statement?.statementId;
  if (!statementId) throw new Error("Точка не вернула statementId");
  let txs: TochkaTx[] | null = null;
  for (let i = 0; i < 10 && !txs; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const r = await json<{ Data?: { Statement?: { status?: string; Transaction?: TochkaTx[] }[] } }>(
      await request(`${base()}/accounts/${encodeURIComponent(p.tochkaAccountId)}/statements/${encodeURIComponent(statementId)}`, { headers: headers() }),
    );
    const st = r.Data?.Statement?.[0];
    if (st && (st.status === "Ready" || st.Transaction)) txs = st.Transaction ?? [];
  }
  if (!txs) throw new Error("Выписка не сформировалась за 15 секунд — повторите позже");
  let created = 0, skipped = 0;
  for (const t of txs) {
    const amount = parseRubles(String(t.Amount?.amount ?? ""));
    const date = (t.documentProcessDate ?? "").slice(0, 10);
    if (!amount || !/^\d{4}-\d{2}-\d{2}$/.test(date)) { skipped++; continue; }
    const income = (t.creditDebitIndicator ?? "").toLowerCase() === "credit";
    const hash = createHash("sha256").update(`tochka|${t.transactionId ?? `${date}|${amount}|${t.description}`}`).digest("hex").slice(0, 40);
    try {
      await db.transaction.create({
        data: {
          legalEntityId: acc.legalEntityId, accountId: acc.id, kind: income ? "INCOME" : "EXPENSE", status: "COMPLETED", amountKop: BigInt(Math.abs(amount)),
          date: parseDateOnly(date), description: (t.description ?? "Операция по выписке Точки").slice(0, 500),
          counterparty: (income ? t.DebtorParty?.name : t.CreditorParty?.name) ?? null, importHash: hash, createdById: p.userId,
        },
      });
      created++;
    } catch (e) {
      if ((e as { code?: string }).code === "P2002") skipped++;
      else throw e;
    }
  }
  await logSync("tochka", "statement", "OK", `Выписка ${p.from}…${p.to}: загружено ${created}, пропущено ${skipped}`, { statementId, total: txs.length });
  return { created, skipped, total: txs.length };
}
