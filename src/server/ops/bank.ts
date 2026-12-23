import "server-only";
import { createHash } from "node:crypto";
import { db } from "@/server/db";
import type { AuthCtx } from "@/server/auth/context";
import { sberbankConfigured, sberbankSyncStatement } from "@/server/integrations/sberbank";
import { parseDateOnly, todayMsk, addDays } from "@/lib/dates";
import { primaryLegalEntityId } from "./api-auth";

export interface SberBankConfig {
  bankName: string;
  bik: string;
  corrAccount: string;
  accountNumber: string;
  inn: string;
  kpp: string;
  /** Номер счёта в СберБизнесе (для боевого API), формат «счёт/БИК». */
  sberAccountId: string;
  linkedAccountId: string;
  lastSyncedAt: string | null;
}

const CONFIG_KEY = "ops.sberbank.config";
/** Старый ключ настроек (до перехода на Сбербанк): читается как запасной, чтобы не потерять связь счёта. */
const LEGACY_CONFIG_KEY = "ops.tochka.config";

export const DEFAULT_SBERBANK_CONFIG: SberBankConfig = {
  bankName: "ПАО «СБЕРБАНК»",
  bik: "044525225",
  corrAccount: "30101810400000000225",
  accountNumber: "40702810938000012345",
  inn: "7701234567",
  kpp: "770101001",
  sberAccountId: "40702810938000012345/044525225",
  linkedAccountId: "",
  lastSyncedAt: null,
};

/** Значения-заглушки старого конфига Точки: при чтении заменяются на реквизиты Сбербанка. */
const LEGACY_PLACEHOLDERS = { bankName: "ООО «Банк Точка»", bik: "044525104", accountNumber: "40702810901500123456", tochkaAccountId: "40702810901500123456/044525104" };

export const AUTO_CATEGORY_RULES: { label: string; kind: "INCOME" | "EXPENSE"; keywords: string[] }[] = [
  { label: "Эквайринг", kind: "INCOME", keywords: ["эквайринг", "сбп", "терминал", "возмещение по операциям", "поступление выручки"] },
  { label: "Поставщики", kind: "EXPENSE", keywords: ["мельница", "молочк", "мука", "масло", "сырьё", "поставк", "ооо ", "ип ", "закупк"] },
  { label: "Аренда", kind: "EXPENSE", keywords: ["аренд", "коммунал", "электроэнерг", "помещен"] },
  { label: "ФОТ", kind: "EXPENSE", keywords: ["зарплат", "аванс", "фот", "сотрудник", "премия", "ведомост"] },
  { label: "Налоги", kind: "EXPENSE", keywords: ["фнс", "енс", "налог", "усн", "страхов", "пфр", "сфр", "ндфл"] },
];

export function detectBankCategory(description: string, counterparty: string | null, kind: "INCOME" | "EXPENSE"): string {
  const hay = `${description} ${counterparty ?? ""}`.toLowerCase();
  for (const rule of AUTO_CATEGORY_RULES) {
    if (rule.kind === kind && rule.keywords.some((k) => hay.includes(k))) {
      return rule.label;
    }
  }
  return kind === "INCOME" ? "Прочие поступления" : "Прочие расходы";
}

export async function getSberbankConfig(): Promise<SberBankConfig> {
  const row = await db.appSetting.findUnique({ where: { key: CONFIG_KEY } });
  if (row) return { ...DEFAULT_SBERBANK_CONFIG, ...((row.value ?? {}) as Partial<SberBankConfig>) };
  const legacy = await db.appSetting.findUnique({ where: { key: LEGACY_CONFIG_KEY } });
  if (!legacy) return { ...DEFAULT_SBERBANK_CONFIG };
  const raw = (legacy.value ?? {}) as Partial<SberBankConfig> & { tochkaAccountId?: string };
  const keep = (v: string | undefined, placeholder: string) => (v && v !== placeholder ? v : undefined);
  return {
    ...DEFAULT_SBERBANK_CONFIG,
    bankName: keep(raw.bankName, LEGACY_PLACEHOLDERS.bankName) ?? DEFAULT_SBERBANK_CONFIG.bankName,
    bik: keep(raw.bik, LEGACY_PLACEHOLDERS.bik) ?? DEFAULT_SBERBANK_CONFIG.bik,
    accountNumber: keep(raw.accountNumber, LEGACY_PLACEHOLDERS.accountNumber) ?? DEFAULT_SBERBANK_CONFIG.accountNumber,
    inn: raw.inn ?? DEFAULT_SBERBANK_CONFIG.inn,
    kpp: raw.kpp ?? DEFAULT_SBERBANK_CONFIG.kpp,
    sberAccountId: keep(raw.tochkaAccountId, LEGACY_PLACEHOLDERS.tochkaAccountId) ?? DEFAULT_SBERBANK_CONFIG.sberAccountId,
    linkedAccountId: raw.linkedAccountId ?? "",
    lastSyncedAt: raw.lastSyncedAt ?? null,
  };
}

export async function saveSberbankConfig(patch: Partial<SberBankConfig>, userId: string): Promise<SberBankConfig> {
  const cur = await getSberbankConfig();
  const next: SberBankConfig = {
    bankName: (patch.bankName ?? cur.bankName).trim().slice(0, 120),
    bik: (patch.bik ?? cur.bik).replace(/[^0-9]/g, "").slice(0, 9),
    corrAccount: (patch.corrAccount ?? cur.corrAccount).replace(/[^0-9]/g, "").slice(0, 20),
    accountNumber: (patch.accountNumber ?? cur.accountNumber).replace(/[^0-9]/g, "").slice(0, 20),
    inn: (patch.inn ?? cur.inn).replace(/[^0-9]/g, "").slice(0, 12),
    kpp: (patch.kpp ?? cur.kpp).replace(/[^0-9]/g, "").slice(0, 9),
    sberAccountId: (patch.sberAccountId ?? cur.sberAccountId).trim().slice(0, 80),
    linkedAccountId: (patch.linkedAccountId ?? cur.linkedAccountId).trim().slice(0, 64),
    lastSyncedAt: patch.lastSyncedAt !== undefined ? patch.lastSyncedAt : cur.lastSyncedAt,
  };
  await db.appSetting.upsert({
    where: { key: CONFIG_KEY },
    create: { key: CONFIG_KEY, value: next as never },
    update: { value: next as never },
  });
  return next;
}

export async function ensureFinanceCategories() {
  const wanted: { name: string; kind: "INCOME" | "EXPENSE" }[] = [
    { name: "Эквайринг", kind: "INCOME" },
    { name: "Прочие поступления", kind: "INCOME" },
    { name: "Поставщики", kind: "EXPENSE" },
    { name: "Аренда", kind: "EXPENSE" },
    { name: "ФОТ", kind: "EXPENSE" },
    { name: "Налоги", kind: "EXPENSE" },
    { name: "Прочие расходы", kind: "EXPENSE" },
  ];
  const existing = await db.financeCategory.findMany({ where: { isArchived: false } });
  const byKey = new Map(existing.map((c) => [`${c.kind}:${c.name.toLowerCase()}`, c]));
  for (const w of wanted) {
    const key = `${w.kind}:${w.name.toLowerCase()}`;
    if (!byKey.has(key)) {
      const created = await db.financeCategory.create({
        data: { name: w.name, kind: w.kind, group: w.kind === "INCOME" ? "REVENUE" : "OPEX" },
      });
      byKey.set(key, created);
    }
  }
  return Array.from(byKey.values());
}

export async function getBankDashboard(ctx: AuthCtx, filters?: { from?: string; to?: string; kind?: string; q?: string; accountId?: string }) {
  const legalEntityId = primaryLegalEntityId(ctx);
  const to = filters?.to && /^\d{4}-\d{2}-\d{2}$/.test(filters.to) ? filters.to : todayMsk();
  const from = filters?.from && /^\d{4}-\d{2}-\d{2}$/.test(filters.from) ? filters.from : addDays(to, -30);

  const [config, accounts, categories, suppliers, drafts] = await Promise.all([
    getSberbankConfig(),
    db.account.findMany({
      where: { legalEntityId: { in: ctx.legalEntityIds }, isArchived: false },
      orderBy: [{ type: "asc" }, { name: "asc" }],
    }),
    ensureFinanceCategories(),
    db.supplier.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true, inn: true },
    }),
    db.bankPaymentDraft.findMany({
      where: { legalEntityId },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
  ]);

  const bankAccounts = accounts.filter((a) => a.type === "BANK");
  const targetAccounts = bankAccounts.length ? bankAccounts : accounts;
  const selectedAccountId = filters?.accountId || config.linkedAccountId || targetAccounts[0]?.id || "";

  const accountIds = filters?.accountId ? [filters.accountId] : targetAccounts.map((a) => a.id);

  // Period transactions
  const txs = await db.transaction.findMany({
    where: {
      legalEntityId: { in: ctx.legalEntityIds },
      ...(accountIds.length ? { accountId: { in: accountIds } } : {}),
      date: { gte: parseDateOnly(from), lte: parseDateOnly(to) },
      status: "COMPLETED",
      ...(filters?.kind === "INCOME" || filters?.kind === "EXPENSE" ? { kind: filters.kind } : {}),
    },
    include: {
      category: { select: { id: true, name: true, kind: true } },
      account: { select: { id: true, name: true, type: true } },
    },
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
    take: 250,
  });

  // Compute all-time balance per account
  const allSums = await db.transaction.groupBy({
    by: ["accountId", "kind"],
    where: { accountId: { in: targetAccounts.map((a) => a.id) }, status: "COMPLETED" },
    _sum: { amountKop: true },
  });

  const periodSums = await db.transaction.groupBy({
    by: ["accountId", "kind"],
    where: {
      accountId: { in: targetAccounts.map((a) => a.id) },
      status: "COMPLETED",
      date: { gte: parseDateOnly(from), lte: parseDateOnly(to) },
    },
    _sum: { amountKop: true },
  });

  const accountCards = targetAccounts.map((acc) => {
    const incAll = Number(allSums.find((s) => s.accountId === acc.id && s.kind === "INCOME")?._sum.amountKop ?? BigInt(0));
    const expAll = Number(allSums.find((s) => s.accountId === acc.id && s.kind === "EXPENSE")?._sum.amountKop ?? BigInt(0));
    const incPeriod = Number(periodSums.find((s) => s.accountId === acc.id && s.kind === "INCOME")?._sum.amountKop ?? BigInt(0));
    const expPeriod = Number(periodSums.find((s) => s.accountId === acc.id && s.kind === "EXPENSE")?._sum.amountKop ?? BigInt(0));
    const balanceKop = Number(acc.openingBalanceKop) + incAll - expAll;
    return {
      id: acc.id,
      name: acc.name,
      type: acc.type,
      bankName: acc.bankName ?? config.bankName,
      balanceKop,
      incomePeriodKop: incPeriod,
      expensePeriodKop: expPeriod,
    };
  });

  const q = (filters?.q ?? "").trim().toLowerCase();
  const filteredTxs = txs
    .map((t) => ({
      id: t.id,
      date: t.date.toISOString().slice(0, 10),
      kind: t.kind as "INCOME" | "EXPENSE" | "TRANSFER",
      amountKop: Number(t.amountKop),
      description: t.description ?? "",
      counterparty: t.counterparty ?? "",
      accountId: t.accountId,
      accountName: t.account.name,
      categoryId: t.categoryId,
      categoryName: t.category?.name ?? detectBankCategory(t.description ?? "", t.counterparty, t.kind === "INCOME" ? "INCOME" : "EXPENSE"),
      autoDetected: !t.categoryId,
      isBankImport: (t.importHash ?? "").length > 0,
    }))
    .filter((t) => !q || t.description.toLowerCase().includes(q) || t.counterparty.toLowerCase().includes(q) || t.categoryName.toLowerCase().includes(q));

  const totals = filteredTxs.reduce(
    (acc, t) => {
      if (t.kind === "INCOME") acc.incomeKop += t.amountKop;
      if (t.kind === "EXPENSE") acc.expenseKop += t.amountKop;
      return acc;
    },
    { incomeKop: 0, expenseKop: 0 },
  );

  return {
    mode: sberbankConfigured() ? ("live" as const) : ("mock" as const),
    config: { ...config, linkedAccountId: selectedAccountId },
    period: { from, to },
    accounts: accountCards,
    transactions: filteredTxs,
    totals,
    categories: categories.map((c) => ({ id: c.id, name: c.name, kind: c.kind })),
    suppliers,
    drafts: drafts.map((d) => ({
      id: d.id,
      accountId: d.accountId,
      supplierId: d.supplierId,
      recipientName: d.recipientName,
      recipientInn: d.recipientInn ?? "",
      recipientKpp: d.recipientKpp ?? "",
      recipientAccount: d.recipientAccount ?? "",
      recipientBik: d.recipientBik ?? "",
      recipientBank: d.recipientBank ?? "",
      amountKop: Number(d.amountKop),
      purpose: d.purpose,
      status: d.status,
      externalId: d.externalId,
      sentAt: d.sentAt?.toISOString() ?? null,
      createdAt: d.createdAt.toISOString(),
    })),
  };
}

export async function syncSberbankStatementOps(ctx: AuthCtx, accountId?: string) {
  const legalEntityId = primaryLegalEntityId(ctx);
  const config = await getSberbankConfig();
  const bankAcc = accountId
    ? await db.account.findFirst({ where: { id: accountId, legalEntityId } })
    : await db.account.findFirst({ where: { legalEntityId, type: "BANK", isArchived: false } })
      ?? await db.account.findFirst({ where: { legalEntityId, isArchived: false } });

  if (!bankAcc) throw new Error("Не найден расчётный счёт для синхронизации");

  const to = todayMsk();
  const from = addDays(to, -14);

  if (sberbankConfigured() && config.sberAccountId) {
    const res = await sberbankSyncStatement({
      sberAccountId: config.sberAccountId,
      accountId: bankAcc.id,
      from,
      to,
      userId: ctx.user.id,
    });
    await saveSberbankConfig({ linkedAccountId: bankAcc.id, lastSyncedAt: new Date().toISOString() }, ctx.user.id);
    return { mode: "live" as const, ...res };
  }

  // Честный режим «Мок / Песочница» СберБизнеса (идемпотентно через importHash)
  const categories = await ensureFinanceCategories();
  const catByName = new Map(categories.map((c) => [c.name, c.id]));

  const mockRows: {
    key: string;
    daysAgo: number;
    kind: "INCOME" | "EXPENSE";
    amountRub: number;
    counterparty: string;
    description: string;
  }[] = [
    { key: "acquiring-1", daysAgo: 0, kind: "INCOME", amountRub: 48650, counterparty: "ПАО СБЕРБАНК (Эквайринг)", description: "Возмещение по операциям эквайринга и СБП за смену" },
    { key: "acquiring-2", daysAgo: 1, kind: "INCOME", amountRub: 53420, counterparty: "ПАО СБЕРБАНК (Эквайринг)", description: "Поступление выручки по терминалам эквайринга" },
    { key: "supplier-flour", daysAgo: 1, kind: "EXPENSE", amountRub: 18400, counterparty: "ООО «ТЕСТ QA Мельница»", description: "Оплата по счёту №412 за муку пшеничную и ржаную, без НДС" },
    { key: "supplier-dairy", daysAgo: 2, kind: "EXPENSE", amountRub: 14950, counterparty: "ООО «ТЕСТ QA Молочка»", description: "Оплата за сливки 33%, молоко и сливочное масло 82,5%" },
    { key: "rent-dec", daysAgo: 3, kind: "EXPENSE", amountRub: 85000, counterparty: "ООО «Центр Недвижимости»", description: "Аренда помещения пекарни и коммунальные услуги за декабрь" },
    { key: "payroll-adv", daysAgo: 4, kind: "EXPENSE", amountRub: 62000, counterparty: "Зарплатный проект СберБизнес", description: "Выплата аванса сотрудникам по ведомости ФОТ №12" },
    { key: "tax-ens", daysAgo: 5, kind: "EXPENSE", amountRub: 21300, counterparty: "УФК (Единый налоговый счёт ФНС)", description: "Пополнение ЕНС: страховые взносы и УСН" },
  ];

  let created = 0;
  let skipped = 0;
  for (const row of mockRows) {
    const dateStr = addDays(to, -row.daysAgo);
    const hash = createHash("sha256").update(`sberbank-mock|${bankAcc.id}|${row.key}`).digest("hex").slice(0, 40);
    // Строки старого мока Точки уже в базе — не дублируем их.
    const legacyHash = createHash("sha256").update(`tochka-mock|${bankAcc.id}|${row.key}`).digest("hex").slice(0, 40);
    if (await db.transaction.findFirst({ where: { importHash: legacyHash }, select: { id: true } })) { skipped++; continue; }
    const autoCat = detectBankCategory(row.description, row.counterparty, row.kind);
    const categoryId = catByName.get(autoCat) ?? null;
    try {
      await db.transaction.create({
        data: {
          legalEntityId,
          accountId: bankAcc.id,
          categoryId,
          kind: row.kind,
          status: "COMPLETED",
          amountKop: BigInt(Math.round(row.amountRub * 100)),
          date: parseDateOnly(dateStr),
          description: row.description,
          counterparty: row.counterparty,
          importHash: hash,
          createdById: ctx.user.id,
        },
      });
      created++;
    } catch (e) {
      if ((e as { code?: string }).code === "P2002") skipped++;
      else throw e;
    }
  }

  await saveSberbankConfig({ linkedAccountId: bankAcc.id, lastSyncedAt: new Date().toISOString() }, ctx.user.id);
  return { mode: "mock" as const, created, skipped, total: mockRows.length };
}

export async function generate1CClientBankExchange(ctx: AuthCtx, filters?: { from?: string; to?: string; accountId?: string }) {
  const data = await getBankDashboard(ctx, filters);
  const now = new Date();
  const fmtDate = (iso: string) => {
    const [y, m, d] = iso.split("-");
    return `${d}.${m}.${y}`;
  };
  const todayFormatted = fmtDate(todayMsk());
  const timeFormatted = now.toTimeString().slice(0, 8);
  const accNo = data.config.accountNumber || "40702810901500123456";
  const orgInn = data.config.inn || "7701234567";
  const orgBik = data.config.bik || "044525225";
  const orgBank = data.config.bankName || "ПАО «СБЕРБАНК»";
  const primaryCard = data.accounts.find((a) => a.id === filters?.accountId) ?? data.accounts[0];
  const finalBalance = primaryCard ? (primaryCard.balanceKop / 100).toFixed(2) : "0.00";
  const totalIn = (data.totals.incomeKop / 100).toFixed(2);
  const totalOut = (data.totals.expenseKop / 100).toFixed(2);

  const lines: string[] = [
    "1CClientBankExchange",
    "ВерсияФормата=1.03",
    "Кодировка=Windows",
    "Отправитель=ладно. OS",
    "Получатель=1С:Бухгалтерия",
    `ДатаСоздания=${todayFormatted}`,
    `ВремяСоздания=${timeFormatted}`,
    `ДатаНачала=${fmtDate(data.period.from)}`,
    `ДатаКонца=${fmtDate(data.period.to)}`,
    `РасчСчет=${accNo}`,
    "СекцияРасчСчет",
    `ДатаНачала=${fmtDate(data.period.from)}`,
    `ДатаКонца=${fmtDate(data.period.to)}`,
    `РасчСчет=${accNo}`,
    `ВсегоПоступило=${totalIn}`,
    `ВсегоСписано=${totalOut}`,
    `КонечныйОстаток=${finalBalance}`,
    "КонецРасчСчет",
  ];

  data.transactions.forEach((tx, idx) => {
    const docDate = fmtDate(tx.date);
    const amount = (tx.amountKop / 100).toFixed(2);
    const isIncome = tx.kind === "INCOME";
    lines.push(
      "СекцияДокумент=Платежное поручение",
      `Номер=${1000 + idx + 1}`,
      `Дата=${docDate}`,
      `Сумма=${amount}`,
      `ПлательщикСчет=${isIncome ? "40702810000000000000" : accNo}`,
      `Плательщик=${isIncome ? tx.counterparty || "Контрагент" : "ладно. (ХЛЕБНО)"}`,
      `ПлательщикИНН=${isIncome ? "" : orgInn}`,
      `ПлательщикБИК=${isIncome ? "" : orgBik}`,
      `ПлательщикБанк1=${isIncome ? "" : orgBank}`,
      `ПолучательСчет=${isIncome ? accNo : "40702810000000000000"}`,
      `Получатель=${isIncome ? "ладно. (ХЛЕБНО)" : tx.counterparty || "Контрагент"}`,
      `ПолучательИНН=${isIncome ? orgInn : ""}`,
      `ПолучательБИК=${isIncome ? orgBik : ""}`,
      `ПолучательБанк1=${isIncome ? orgBank : ""}`,
      `ВидОплаты=01`,
      `НазначениеПлатежа=${(tx.description || tx.categoryName).replace(/[\r\n]+/g, " ")}`,
      "КонецДокумента",
    );
  });

  lines.push("КонецФайла", "");
  return lines.join("\r\n");
}

export async function generateBankCsv(ctx: AuthCtx, filters?: { from?: string; to?: string; accountId?: string }) {
  const data = await getBankDashboard(ctx, filters);
  const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const header = ["Дата", "Тип", "Счёт", "Контрагент", "Статья", "Сумма (₽)", "Назначение платежа"].map(esc).join(";");
  const rows = data.transactions.map((t) =>
    [
      t.date,
      t.kind === "INCOME" ? "Приход" : "Расход",
      t.accountName,
      t.counterparty || "—",
      t.categoryName,
      ((t.kind === "EXPENSE" ? -t.amountKop : t.amountKop) / 100).toFixed(2).replace(".", ","),
      t.description,
    ]
      .map(esc)
      .join(";"),
  );
  const summaryRow = [
    "ИТОГО",
    `Приход: ${(data.totals.incomeKop / 100).toFixed(2).replace(".", ",")} ₽`,
    `Расход: ${(data.totals.expenseKop / 100).toFixed(2).replace(".", ",")} ₽`,
    "",
    "",
    ((data.totals.incomeKop - data.totals.expenseKop) / 100).toFixed(2).replace(".", ","),
    `Период ${data.period.from} — ${data.period.to}`,
  ]
    .map(esc)
    .join(";");
  return "\uFEFF" + [header, ...rows, summaryRow].join("\r\n") + "\r\n";
}
